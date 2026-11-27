// Source: fixed main de52d696 WorkspaceManager.searchPattern / replaceAllInWorkspace
// and WorkspaceReplaceRegressionTests. Matching uses full-document ICU multiline;
// replacement expansion follows Foundation templates, not ICU/JavaScript templates.
use super::search_regex::{escape_literal, IcuRegex};
use crate::files::{FileError, MAX_FILE_BYTES};
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug)]
pub(super) struct ReplaceText {
    pub text: String,
    pub match_count: usize,
    pub changed: bool,
}

enum TemplatePart {
    Literal(String),
    Capture(usize), // Index into the unique requested ICU groups.
}

pub(super) struct ReplaceMatcher {
    regex: IcuRegex,
    parts: Vec<TemplatePart>,
    groups: Vec<usize>,
}

fn cancelled(cancel: &AtomicBool) -> Result<(), FileError> {
    if cancel.load(Ordering::Acquire) {
        Err(FileError::new(
            "workspaceSearchCancelled",
            "replacement cancelled",
        ))
    } else {
        Ok(())
    }
}

fn output_too_large() -> FileError {
    FileError::new(
        "workspaceReplaceOutputTooLarge",
        "replacement exceeds 64 MiB of UTF-8 text",
    )
}

impl ReplaceMatcher {
    pub fn new(
        query: &str,
        replacement: &str,
        match_case: bool,
        whole_word: bool,
        is_regex: bool,
    ) -> Result<Self, FileError> {
        // Avoid copying an arbitrarily large caller-owned replacement/template.
        if replacement.len() as u64 > MAX_FILE_BYTES {
            return Err(output_too_large());
        }
        let core = if is_regex {
            query.to_owned()
        } else {
            escape_literal(query)
        };
        let pattern = if whole_word {
            if is_regex {
                format!(r"\b(?:{core})\b")
            } else {
                format!(r"\b{core}\b")
            }
        } else {
            core
        };
        // Foundation rejects an empty pattern. Explicit zero-width regexes
        // such as (?:), ^ and lookarounds remain valid.
        if pattern.is_empty() {
            return Err(FileError::new("workspaceSearchRegex", "empty pattern"));
        }
        let regex = IcuRegex::compile(&pattern, match_case)?;
        let (parts, groups) = if is_regex {
            parse_template(replacement, regex.capture_group_count()?)
        } else {
            (vec![TemplatePart::Literal(replacement.to_owned())], vec![])
        };
        Ok(Self {
            regex,
            parts,
            groups,
        })
    }

    pub fn transform(&mut self, text: &str, cancel: &AtomicBool) -> Result<ReplaceText, FileError> {
        cancelled(cancel)?;
        let mut output = OutputText::default();
        let mut previous_end = 0;
        let parts = &self.parts;
        let count = self.regex.for_each_match(
            text,
            cancel,
            &self.groups,
            |units, (start, end), captures| {
                if start < previous_end {
                    return Err(FileError::new(
                        "workspaceSearchRegex",
                        "overlapping matches",
                    ));
                }
                output.append_utf16(&units[previous_end..start], cancel)?;
                for part in parts {
                    cancelled(cancel)?;
                    match part {
                        TemplatePart::Literal(literal) => output.append_text(literal, cancel)?,
                        TemplatePart::Capture(index) => {
                            if let Some((start, end)) = captures[*index] {
                                output.append_utf16(&units[start..end], cancel)?;
                            }
                        }
                    }
                }
                previous_end = end;
                Ok(())
            },
        )?;
        if count == 0 {
            if text.len() as u64 > MAX_FILE_BYTES {
                return Err(output_too_large());
            }
            cancelled(cancel)?;
            return Ok(ReplaceText {
                text: text.to_owned(),
                match_count: 0,
                changed: false,
            });
        }
        // Do not duplicate all UTF-16 text just to append the tail. ICU still
        // owns the original UTF-16 buffer through this call.
        self.regex
            .with_text_tail(previous_end, |tail| output.append_utf16(tail, cancel))?;
        let replaced = output.finish(cancel)?;
        Ok(ReplaceText {
            changed: replaced != text,
            text: replaced,
            match_count: count,
        })
    }
}

fn parse_template(template: &str, group_count: usize) -> (Vec<TemplatePart>, Vec<usize>) {
    // Foundation consumes a fixed digit width based on its capture count. It
    // drops nonexistent/optional groups and leaves extra digits as literals.
    let digits = group_count.max(1).ilog10() as usize + 1;
    let mut chars = template.chars().peekable();
    let mut literal = String::new();
    let mut parts = Vec::new();
    let mut groups = Vec::new();
    while let Some(point) = chars.next() {
        if point == '\\' {
            if let Some(next) = chars.next() {
                literal.push(next);
            }
        } else if point == '$' && chars.peek().is_some_and(char::is_ascii_digit) {
            let mut group = 0usize;
            for _ in 0..digits {
                let Some(next) = chars.peek().copied().filter(char::is_ascii_digit) else {
                    break;
                };
                group = group * 10 + (next as usize - '0' as usize);
                chars.next();
            }
            if group <= group_count {
                if !literal.is_empty() {
                    parts.push(TemplatePart::Literal(std::mem::take(&mut literal)));
                }
                let index = if let Some(index) = groups.iter().position(|item| *item == group) {
                    index
                } else {
                    groups.push(group);
                    groups.len() - 1
                };
                parts.push(TemplatePart::Capture(index));
            }
        } else {
            literal.push(point);
        }
    }
    if !literal.is_empty() {
        parts.push(TemplatePart::Literal(literal));
    }
    (parts, groups)
}

// Streaming UTF-16 decoding retains a high surrogate across pieces. This
// preserves Foundation behavior even for explicit surrogate capture patterns.
// Capacity and every append are bounded by actual UTF-8 output bytes.
#[derive(Default)]
struct OutputText {
    text: String,
    high: Option<u16>,
}

impl OutputText {
    fn reserve(&mut self, extra: usize) -> Result<(), FileError> {
        let needed = self
            .text
            .len()
            .checked_add(extra)
            .filter(|size| *size as u64 <= MAX_FILE_BYTES)
            .ok_or_else(output_too_large)?;
        if needed > self.text.capacity() {
            let capacity = self
                .text
                .capacity()
                .saturating_mul(2)
                .max(4096)
                .max(needed)
                .min(MAX_FILE_BYTES as usize);
            self.text
                .try_reserve_exact(capacity - self.text.len())
                .map_err(|_| output_too_large())?;
        }
        Ok(())
    }
    fn push(&mut self, point: char) -> Result<(), FileError> {
        self.reserve(point.len_utf8())?;
        self.text.push(point);
        Ok(())
    }
    fn flush_high(&mut self) -> Result<(), FileError> {
        if self.high.take().is_some() {
            self.push(char::REPLACEMENT_CHARACTER)?;
        }
        Ok(())
    }
    fn append_text(&mut self, text: &str, cancel: &AtomicBool) -> Result<(), FileError> {
        if text.is_empty() {
            return Ok(());
        }
        self.flush_high()?;
        let mut start = 0;
        while start < text.len() {
            cancelled(cancel)?;
            let mut end = (start + 16_384).min(text.len());
            while !text.is_char_boundary(end) {
                end -= 1;
            }
            self.reserve(end - start)?;
            self.text.push_str(&text[start..end]);
            start = end;
        }
        Ok(())
    }
    fn append_utf16(&mut self, text: &[u16], cancel: &AtomicBool) -> Result<(), FileError> {
        for (index, &unit) in text.iter().enumerate() {
            if index & 4095 == 0 {
                cancelled(cancel)?;
            }
            if let Some(high) = self.high.take() {
                if (0xdc00..=0xdfff).contains(&unit) {
                    let scalar = 0x10000 + ((high as u32 - 0xd800) << 10) + (unit as u32 - 0xdc00);
                    self.push(char::from_u32(scalar).expect("paired UTF-16 surrogate"))?;
                    continue;
                }
                self.push(char::REPLACEMENT_CHARACTER)?;
            }
            if (0xd800..=0xdbff).contains(&unit) {
                self.high = Some(unit);
            } else if (0xdc00..=0xdfff).contains(&unit) {
                self.push(char::REPLACEMENT_CHARACTER)?;
            } else {
                self.push(char::from_u32(unit as u32).expect("non-surrogate UTF-16 unit"))?;
            }
        }
        Ok(())
    }
    fn finish(mut self, cancel: &AtomicBool) -> Result<String, FileError> {
        self.flush_high()?;
        cancelled(cancel)?;
        Ok(self.text)
    }
}
