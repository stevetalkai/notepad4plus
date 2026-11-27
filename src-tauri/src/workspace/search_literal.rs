// Foundation accepts canonical equivalents and complete case expansions, but
// not half of ß -> ss. Map normalized scalars back to the original UTF-16 text.
// Known scalar differences are recorded in the R06 migration notes and tests.
use super::search_read::cancelled;
use crate::files::FileError;
use icu_casemap::CaseMapper;
use icu_normalizer::{
    properties::CanonicalCombiningClassMapBorrowed, ComposingNormalizer, DecomposingNormalizer,
};
use std::{
    collections::{HashMap, VecDeque},
    sync::atomic::AtomicBool,
};
use unicode_segmentation::UnicodeSegmentation;

const CHECK_INTERVAL: usize = 256;
const FIND_CHUNK_BYTES: usize = 16 * 1024;

pub(super) fn normalize_query(text: &str, match_case: bool) -> String {
    let normalized = ComposingNormalizer::new_nfc().normalize(text);
    if match_case {
        return normalized.into_owned();
    }
    let folded = CaseMapper::new().fold_string(&normalized);
    ComposingNormalizer::new_nfc()
        .normalize(&folded)
        .into_owned()
}

#[derive(Clone, Copy, Debug)]
struct SourceSpan {
    byte_start: usize,
    byte_end: usize,
    utf16_start: usize,
}
impl SourceSpan {
    fn union(self, other: Self) -> Self {
        Self {
            byte_start: self.byte_start.min(other.byte_start),
            byte_end: self.byte_end.max(other.byte_end),
            utf16_start: if self.byte_start <= other.byte_start {
                self.utf16_start
            } else {
                other.utf16_start
            },
        }
    }

    fn overlaps(self, other: Self) -> bool {
        self.byte_start < other.byte_end && other.byte_start < self.byte_end
    }
}

#[derive(Debug)]
struct MappedScalar {
    point: char,
    source: SourceSpan,
}

#[derive(Clone, Copy, Debug)]
enum Origin {
    // ASCII runs need a single entry, including case-insensitive runs. This
    // avoids an allocation per character for the common 1 MB ASCII file.
    Ascii {
        byte_start: usize,
        utf16_start: usize,
    },
    Scalar(SourceSpan),
}
#[derive(Debug)]
struct Mapping {
    output_start: usize,
    origin: Origin,
}

#[derive(Debug)]
pub(super) struct LiteralText {
    source: String,
    text: String,
    mappings: Vec<Mapping>,
    canonical_clusters: Vec<(usize, usize)>,
    match_case: bool,
}
impl LiteralText {
    pub fn new(text: &str, match_case: bool, cancel: &AtomicBool) -> Result<Self, FileError> {
        Self::new_with_hook(text, match_case, cancel, |_| {})
    }

    // The no-op production hook lets tests cancel at a real work checkpoint
    // without thread scheduling, sleeps, or wall-clock thresholds.
    pub fn new_with_hook(
        text: &str,
        match_case: bool,
        cancel: &AtomicBool,
        mut hook: impl FnMut(usize),
    ) -> Result<Self, FileError> {
        cancelled(cancel)?;
        let mut mapped = Self {
            source: text.to_owned(),
            text: String::with_capacity(text.len()),
            mappings: Vec::new(),
            canonical_clusters: Vec::new(),
            match_case,
        };
        let mut source_utf16 = 0;
        for (cluster, (byte_start, grapheme)) in text.grapheme_indices(true).enumerate() {
            if cluster.is_multiple_of(CHECK_INTERVAL) {
                hook(byte_start);
            }
            checkpoint(cancel, cluster)?;
            if grapheme.is_ascii() {
                if !matches!(
                    mapped.mappings.last().map(|m| &m.origin),
                    Some(Origin::Ascii { .. })
                ) {
                    mapped.mappings.push(Mapping {
                        output_start: mapped.text.len(),
                        origin: Origin::Ascii {
                            byte_start,
                            utf16_start: source_utf16,
                        },
                    });
                }
                for byte in grapheme.bytes() {
                    mapped.text.push(if match_case {
                        byte
                    } else {
                        byte.to_ascii_lowercase()
                    } as char);
                }
                source_utf16 += grapheme.len();
                continue;
            }

            let mut points = Vec::new();
            for (index, (offset, point)) in grapheme.char_indices().enumerate() {
                if index.is_multiple_of(CHECK_INTERVAL) {
                    hook(byte_start + offset);
                }
                checkpoint(cancel, index)?;
                points.push(MappedScalar {
                    point,
                    source: SourceSpan {
                        byte_start: byte_start + offset,
                        byte_end: byte_start + offset + point.len_utf8(),
                        utf16_start: source_utf16,
                    },
                });
                source_utf16 += point.len_utf16();
            }
            let (mut points, canonical_changed) = normalize_mapped(points, cancel)?;
            let mut folded_composition_changed = false;
            if !match_case {
                let mut folded = Vec::new();
                for (index, scalar) in points.into_iter().enumerate() {
                    checkpoint(cancel, index)?;
                    let point = scalar.point.to_string();
                    for point in CaseMapper::new().fold_string(&point).chars() {
                        folded.push(MappedScalar {
                            point,
                            source: scalar.source,
                        });
                    }
                }
                (points, folded_composition_changed) = normalize_mapped(folded, cancel)?;
            }
            if canonical_changed || folded_composition_changed {
                mapped
                    .canonical_clusters
                    .push((byte_start, byte_start + grapheme.len()));
            }
            for (index, scalar) in points.into_iter().enumerate() {
                checkpoint(cancel, index)?;
                mapped.mappings.push(Mapping {
                    output_start: mapped.text.len(),
                    origin: Origin::Scalar(scalar.source),
                });
                mapped.text.push(scalar.point);
            }
        }
        cancelled(cancel)?;
        Ok(mapped)
    }

    pub fn find(
        &self,
        query: &str,
        cancel: &AtomicBool,
    ) -> Result<Option<(usize, usize)>, FileError> {
        self.find_with_hook(query, cancel, |_| {})
    }

    pub fn find_with_hook(
        &self,
        query: &str,
        cancel: &AtomicBool,
        mut hook: impl FnMut(usize),
    ) -> Result<Option<(usize, usize)>, FileError> {
        cancelled(cancel)?;
        if query.is_empty() {
            return Ok(None);
        }
        let mut offset = 0;
        while offset < self.text.len() {
            hook(offset);
            cancelled(cancel)?;
            // Search bounded windows with enough overlap for a whole query.
            // UTF-8 boundaries can move a byte limit back by at most 3 bytes.
            let limit = byte_boundary(&self.text, offset.saturating_add(FIND_CHUNK_BYTES));
            let end = byte_boundary(&self.text, limit.saturating_add(query.len()));
            let Some(relative) = self.text[offset..end].find(query) else {
                offset = limit;
                continue;
            };
            let start = offset + relative;
            if start >= limit {
                offset = limit;
                continue;
            }
            let end = start + query.len();
            let source = self.source_span(start, end, cancel)?;
            if self.complete_source_range(start, end, source, cancel)? {
                let original = &self.source[source.byte_start..source.byte_end];
                // Re-normalizing this source slice rejects half of a full case
                // expansion and matches that skip a reordered combining mark.
                if normalize_checked(original, self.match_case, cancel)? == query {
                    let mut length = 0;
                    for (index, point) in original.chars().enumerate() {
                        checkpoint(cancel, index)?;
                        length += point.len_utf16();
                    }
                    cancelled(cancel)?;
                    return Ok(Some((source.utf16_start, source.utf16_start + length)));
                }
            }
            offset = start
                + self.text[start..]
                    .chars()
                    .next()
                    .expect("nonempty match")
                    .len_utf8();
        }
        cancelled(cancel)?;
        Ok(None)
    }

    fn source_span(
        &self,
        start: usize,
        end: usize,
        cancel: &AtomicBool,
    ) -> Result<SourceSpan, FileError> {
        let first = self.mappings.partition_point(|m| m.output_start <= start) - 1;
        let last = self.mappings.partition_point(|m| m.output_start < end);
        let mut span = None;
        for (index, mapping_index) in (first..last).enumerate() {
            checkpoint(cancel, index)?;
            let mapping = &self.mappings[mapping_index];
            let source = match mapping.origin {
                Origin::Scalar(source) => source,
                Origin::Ascii {
                    byte_start,
                    utf16_start,
                } => {
                    let next = self
                        .mappings
                        .get(mapping_index + 1)
                        .map_or(self.text.len(), |m| m.output_start);
                    let from = start.max(mapping.output_start) - mapping.output_start;
                    let to = end.min(next) - mapping.output_start;
                    SourceSpan {
                        byte_start: byte_start + from,
                        byte_end: byte_start + to,
                        utf16_start: utf16_start + from,
                    }
                }
            };
            span = Some(span.map_or(source, |prior: SourceSpan| prior.union(source)));
        }
        Ok(span.expect("nonempty match has a source range"))
    }

    fn complete_source_range(
        &self,
        start: usize,
        end: usize,
        source: SourceSpan,
        cancel: &AtomicBool,
    ) -> Result<bool, FileError> {
        // Reject incomplete expansions before expensive slice normalization.
        // For example, searching sss in ßß must not normalize long overlapping
        // candidates over and over before it discovers a partial expansion.
        if let Some(point) = self.text[..start].chars().next_back() {
            if source.overlaps(self.source_span(start - point.len_utf8(), start, cancel)?) {
                return Ok(false);
            }
        }
        if let Some(point) = self.text[end..].chars().next() {
            if source.overlaps(self.source_span(end, end + point.len_utf8(), cancel)?) {
                return Ok(false);
            }
        }
        // A normalized accent cluster can end before ZWJ, as Foundation does.
        // Keep the previous rejection of a prefix followed by another accent
        // or CGJ. Unchanged scalar clusters retain the documented differences.
        let index = self
            .canonical_clusters
            .partition_point(|&(a, _)| a < source.byte_end);
        if let Some(&(first, last)) = index
            .checked_sub(1)
            .and_then(|i| self.canonical_clusters.get(i))
        {
            if first < source.byte_end && source.byte_end < last {
                if !self.source[source.byte_end..].starts_with('\u{200d}') {
                    return Ok(false);
                }
                // Foundation keeps Hangul Jamo + ZWJ indivisible when searched
                // as a composed syllable. Only accent composition gets this
                // exception; unchanged composed syllables retain scalar ranges.
                let ccc = CanonicalCombiningClassMapBorrowed::new();
                let nfd = DecomposingNormalizer::new_nfd();
                let mut accent = false;
                for (index, point) in self.source[source.byte_start..source.byte_end]
                    .chars()
                    .enumerate()
                {
                    checkpoint(cancel, index)?;
                    if nfd
                        .normalize_iter(std::iter::once(point))
                        .any(|part| ccc.get_u8(part) != 0)
                    {
                        accent = true;
                        break;
                    }
                }
                if !accent {
                    return Ok(false);
                }
            }
        }
        Ok(true)
    }
}

fn checkpoint(cancel: &AtomicBool, index: usize) -> Result<(), FileError> {
    if index.is_multiple_of(CHECK_INTERVAL) {
        cancelled(cancel)?;
    }
    Ok(())
}

fn byte_boundary(text: &str, requested: usize) -> usize {
    let mut end = requested.min(text.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    end
}

fn normalize_checked(
    text: &str,
    match_case: bool,
    cancel: &AtomicBool,
) -> Result<String, FileError> {
    cancelled(cancel)?;
    let normalized = ComposingNormalizer::new_nfc().normalize(text);
    cancelled(cancel)?;
    if match_case {
        return Ok(normalized.into_owned());
    }
    let folded = CaseMapper::new().fold_string(&normalized);
    cancelled(cancel)?;
    let composed = ComposingNormalizer::new_nfc()
        .normalize(&folded)
        .into_owned();
    cancelled(cancel)?;
    Ok(composed)
}

fn normalize_mapped(
    points: Vec<MappedScalar>,
    cancel: &AtomicBool,
) -> Result<(Vec<MappedScalar>, bool), FileError> {
    let mut raw = String::new();
    for (index, scalar) in points.iter().enumerate() {
        checkpoint(cancel, index)?;
        raw.push(scalar.point);
    }
    cancelled(cancel)?;
    // Each library normalization call is bounded by one input grapheme. ICU
    // does not expose cancellation within that call; check both sides of it.
    let normalized = ComposingNormalizer::new_nfc().normalize(&raw);
    cancelled(cancel)?;
    if normalized == raw {
        return Ok((points, false));
    }

    // NFC preserves the NFD scalars and their stable ordering for equal keys.
    // Keep queues local to this grapheme instead of a dictionary for the file.
    let nfd = DecomposingNormalizer::new_nfd();
    let mut origins: HashMap<char, VecDeque<SourceSpan>> = HashMap::new();
    for (index, scalar) in points.into_iter().enumerate() {
        checkpoint(cancel, index)?;
        for part in nfd.normalize_iter(std::iter::once(scalar.point)) {
            origins.entry(part).or_default().push_back(scalar.source);
        }
    }
    let mut output = Vec::new();
    for (index, point) in normalized.chars().enumerate() {
        checkpoint(cancel, index)?;
        let mut span = None;
        for part in nfd.normalize_iter(std::iter::once(point)) {
            let source = origins
                .get_mut(&part)
                .and_then(VecDeque::pop_front)
                .expect("NFC preserves the source NFD scalars");
            span = Some(span.map_or(source, |prior: SourceSpan| prior.union(source)));
        }
        output.push(MappedScalar {
            point,
            source: span.expect("scalar has an NFD mapping"),
        });
    }
    cancelled(cancel)?;
    Ok((output, true))
}
