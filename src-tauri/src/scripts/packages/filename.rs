use unicode_segmentation::UnicodeSegmentation;

/// Main VM:8502–8511, followed by explicit Windows filename and component-size additions.
pub(super) fn suggested_name(value: &str) -> String {
    let trimmed = value.trim_matches(|c: char| c.is_whitespace() || c == '\u{200b}');
    let cleaned: String = trimmed
        .chars()
        .map(|c| {
            if c.is_control() || "/:\\?%*|\"<>".contains(c) || c == ' ' {
                '-'
            } else {
                c
            }
        })
        .collect();
    let cleaned = cleaned.trim_matches(['.', '-', ' ']);
    let mut base = if cleaned.is_empty() {
        "script".to_owned()
    } else {
        cleaned.to_owned()
    };
    if reserved_windows_name(&base) {
        base.insert_str(0, "script-");
    }
    let mut byte_count = 0;
    let mut unit_count = 0;
    let bounded: String = base
        .graphemes(true)
        .take_while(|grapheme| {
            byte_count += grapheme.len();
            unit_count += grapheme.encode_utf16().count();
            byte_count <= 240 && unit_count <= 240
        })
        .collect();
    let bounded = bounded.trim_matches(['.', '-', ' ']);
    format!(
        "{}.nppscript",
        if bounded.is_empty() {
            "script"
        } else {
            bounded
        }
    )
}

fn reserved_windows_name(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end_matches(' ')
        .to_ascii_uppercase();
    if ["CON", "PRN", "AUX", "NUL", "CLOCK$", "CONIN$", "CONOUT$"].contains(&stem.as_str()) {
        return true;
    }
    for prefix in ["COM", "LPT"] {
        if let Some(number) = stem.strip_prefix(prefix) {
            if ["1", "2", "3", "4", "5", "6", "7", "8", "9", "¹", "²", "³"].contains(&number) {
                return true;
            }
        }
    }
    false
}
