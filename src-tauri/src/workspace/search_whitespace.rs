// Fixed main uses Foundation CharacterSet.whitespacesAndNewlines for search
// input, blank paragraphs and target-filter trimming. Its 26 scalars include
// U+0085 and U+200B; U+FEFF, U+180E, U+2060 and NUL are ordinary content.
pub(super) fn is_search_whitespace(point: char) -> bool {
    matches!(
        point,
        '\u{0009}'..='\u{000d}'
            | '\u{0020}'
            | '\u{0085}'
            | '\u{00a0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200b}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202f}'
            | '\u{205f}'
            | '\u{3000}'
    )
}

pub(super) fn trim_search_text(text: &str) -> &str {
    text.trim_matches(is_search_whitespace)
}

// WorkspaceFileSearch's ordinary row previews use .whitespaces, not
// .whitespacesAndNewlines. Keep NEL and the other editor-internal separators.
pub(super) fn trim_line_preview(text: &str) -> &str {
    text.trim_matches(|point| {
        is_search_whitespace(point)
            && !matches!(
                point,
                '\u{000a}'..='\u{000d}' | '\u{0085}' | '\u{2028}' | '\u{2029}'
            )
    })
}
