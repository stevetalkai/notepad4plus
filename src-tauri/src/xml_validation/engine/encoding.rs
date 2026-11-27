//! Snapshot encoding behavior comes from fixed-main XMLValidationService.swift:33–36.
use std::borrow::Cow;

/// Rewrites only a leading XML declaration's encoding attribute. Actual XML parsing
/// and rejection of malformed declarations are always performed by libxml2.
pub(super) fn utf8_snapshot(text: &str) -> Cow<'_, str> {
    let bytes = text.as_bytes();
    if !bytes.starts_with(b"<?xml") || !bytes.get(5).is_some_and(u8::is_ascii_whitespace) {
        return Cow::Borrowed(text);
    }
    rewrite_declaration(text, text[2..].find('?').map(|i| i + 2))
}

fn rewrite_declaration(text: &str, end: Option<usize>) -> Cow<'_, str> {
    let Some(end) = end else {
        return Cow::Borrowed(text);
    };
    let bytes = text.as_bytes();
    let mut cursor = 6;
    while cursor + 8 <= end {
        if &bytes[cursor..cursor + 8] != b"encoding" {
            cursor += 1;
            continue;
        }
        let mut quote = cursor + 8;
        while quote < end && bytes[quote].is_ascii_whitespace() {
            quote += 1;
        }
        if bytes.get(quote) != Some(&b'=') {
            cursor += 8;
            continue;
        }
        quote += 1;
        while quote < end && bytes[quote].is_ascii_whitespace() {
            quote += 1;
        }
        if !matches!(bytes.get(quote), Some(b'\'' | b'"')) {
            cursor += 8;
            continue;
        }
        let value = quote + 1;
        let Some(length) = bytes[value..end]
            .iter()
            .position(|b| matches!(b, b'\'' | b'"'))
        else {
            return Cow::Borrowed(text);
        };
        let close = value + length;
        let mut result = String::with_capacity(text.len() + 7);
        result.push_str(&text[..quote]);
        result.push_str("\"UTF-8\"");
        result.push_str(&text[close + 1..]);
        return Cow::Owned(result);
    }
    Cow::Borrowed(text)
}

/// Convert only document columns, with one ordered scan of CR/LF/CRLF lines.
pub(super) fn normalize_columns(text: &str, issues: &mut [super::EngineIssue]) {
    let mut order: Vec<usize> = issues
        .iter()
        .enumerate()
        .filter_map(|(i, issue)| issue.is_document.then_some(i))
        .collect();
    order.sort_unstable_by_key(|&i| (issues[i].line, issues[i].column));
    let mut row = text;
    let mut line = 1;
    let mut group = 0;
    while group < order.len() {
        let target = issues[order[group]].line;
        while line < target {
            let Some(end) = row.find(['\r', '\n']) else {
                return;
            };
            let width =
                if row.as_bytes()[end] == b'\r' && row.as_bytes().get(end + 1) == Some(&b'\n') {
                    2
                } else {
                    1
                };
            row = &row[end + width..];
            line += 1;
        }
        let end = row.find(['\r', '\n']).unwrap_or(row.len());
        let mut chars = row[..end].chars();
        let (mut scalar, mut utf16) = (1_u32, 1_u32);
        while group < order.len() && issues[order[group]].line == line {
            let index = order[group];
            while scalar < issues[index].column {
                let Some(ch) = chars.next() else { break };
                scalar += 1;
                utf16 = utf16.saturating_add(ch.len_utf16() as u32);
            }
            issues[index].column = utf16;
            group += 1;
        }
    }
}
