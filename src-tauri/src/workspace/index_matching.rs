use icu_casemap::CaseMapper;
use icu_normalizer::ComposingNormalizer;

pub(super) fn folded_query(text: &str) -> String {
    let normalized = ComposingNormalizer::new_nfc().normalize(text);
    let folded = CaseMapper::new().fold_string(&normalized);
    ComposingNormalizer::new_nfc()
        .normalize(&folded)
        .into_owned()
}

// Foundation rejects half of a full mapping (ß -> ss, İ -> i + dot). Retain
// normalized original scalar boundaries, not grapheme boundaries: individual
// emoji inside a ZWJ family may match. This intentionally is not ICU collation
// search; see Docs/TauriRebuild/unicode-location-matching.md for measured limits.
pub(super) struct FoldedText {
    text: String,
    // Only expansion interiors are retained, rather than every path character.
    forbidden: Vec<usize>,
}

impl FoldedText {
    pub fn new(text: &str) -> Self {
        let normalized = ComposingNormalizer::new_nfc().normalize(text);
        let mut raw = String::new();
        let mut boundaries = vec![0];
        let mut forbidden = Vec::new();
        for point in normalized.chars() {
            let mut buffer = [0; 4];
            let mapped = CaseMapper::new().fold_string(point.encode_utf8(&mut buffer));
            let offset = raw.len();
            forbidden.extend(
                mapped
                    .char_indices()
                    .skip(1)
                    .map(|(index, _)| offset + index),
            );
            raw.push_str(&mapped);
            boundaries.push(raw.len());
        }
        let text = ComposingNormalizer::new_nfc().normalize(&raw).into_owned();
        if raw != text {
            let mut normalized_boundaries: Vec<_> = boundaries
                .into_iter()
                .map(|index| {
                    ComposingNormalizer::new_nfc()
                        .normalize(&raw[..index])
                        .len()
                })
                .collect();
            normalized_boundaries.sort_unstable();
            normalized_boundaries.dedup();
            forbidden = text
                .char_indices()
                .map(|(index, _)| index)
                .filter(|index| normalized_boundaries.binary_search(index).is_err())
                .collect();
        }
        Self { text, forbidden }
    }

    pub fn contains(&self, query: &str) -> bool {
        if query.is_empty() {
            return true;
        }
        let mut offset = 0;
        while let Some(relative) = self.text[offset..].find(query) {
            let start = offset + relative;
            let end = start + query.len();
            if self.forbidden.binary_search(&start).is_err()
                && self.forbidden.binary_search(&end).is_err()
            {
                return true;
            }
            offset = start
                + self.text[start..]
                    .chars()
                    .next()
                    .expect("nonempty query matched a scalar")
                    .len_utf8();
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::{folded_query, FoldedText};

    fn matches(text: &str, query: &str) -> bool {
        FoldedText::new(text).contains(&folded_query(query))
    }

    #[test]
    fn former_plain_contains_accepts_partial_expansions_but_matching_rejects_them() {
        for (text, query) in [("ß", "s"), ("Straße", "stras"), ("ﬃ", "f"), ("İ", "i")] {
            assert!(folded_query(text).contains(&folded_query(query)));
            assert!(!matches(text, query), "{text:?} / {query:?}");
        }
    }

    #[test]
    fn complete_expansions_and_later_complete_matches_remain_available() {
        for (text, query) in [
            ("Straße", "STRASSE"),
            ("ẞ", "ss"),
            ("ﬃ", "ffi"),
            ("İ", "i\u{307}"),
            ("ßs", "s"),
            ("ﬃf", "f"),
        ] {
            assert!(matches(text, query), "{text:?} / {query:?}");
        }
        assert!(!matches("ßß", "sss"));
    }

    #[test]
    fn canonical_forms_and_sigma_match_without_removing_accents() {
        assert!(matches("cafe\u{301}", "CAFÉ"));
        assert!(matches("J\u{30c}", "ǰ"));
        assert!(matches("Σςσ", "ς"));
        assert!(!matches("é", "e"));
        assert!(!matches("J\u{30c}", "j"));
        assert!(!matches("ı", "i"));
    }

    #[test]
    fn scalar_boundaries_allow_family_emoji_and_document_remaining_foundation_limits() {
        assert!(matches("👨‍👩‍👧", "👩"));
        // Foundation on the development host reports false for these three;
        // Unicode full folding/scalar matching deliberately remains different.
        assert!(matches("𐐀", "𐐨"));
        assert!(matches("👋🏽", "👋"));
        assert!(matches("♥︎", "♥"));
        // Foundation reports true only for the decomposed standalone accent.
        assert!(!matches("e\u{301}", "\u{301}"));
        assert!(!matches("é", "\u{301}"));
    }

    #[test]
    fn spaces_and_empty_queries_remain_literal_in_the_pure_matcher() {
        assert!(matches("/folder/file.txt", ""));
        assert!(!matches("/folder/file.txt", " file"));
        assert!(!matches("/folder/file.txt", "*.txt"));
    }
}
