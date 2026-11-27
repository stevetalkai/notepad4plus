//! Derive the renderer's decoded image destinations from the same source. Fixed
//! main's regex parser relied on a directory-server fallback for these forms;
//! single-file URLs require explicit registration instead. Not a path endpoint.
use regex::Regex;
use std::collections::HashMap;

pub(super) struct RenderedReference {
    pub raw: String,
    pub rendered: String,
    pub legacy_inline_key: Option<String>,
}
fn reference(raw: &str, rendered: String, inline: bool) -> RenderedReference {
    let legacy_inline_key = inline
        .then(|| raw.split_once(')').map(|x| x.0.to_string()))
        .flatten();
    RenderedReference {
        raw: raw.to_string(),
        rendered,
        legacy_inline_key,
    }
}
pub(super) fn image_references(source: &str) -> Vec<RenderedReference> {
    let source = super::references::without_code(source);
    let mut result = Vec::new();
    let html = Regex::new(r#"(?i)<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']"#).expect("image src");
    for found in html.captures_iter(&source) {
        result.push(reference(&found[1], entities(&found[1], true), false));
    }
    let definition =
        Regex::new(r"(?m)^\s{0,3}\[([^\]\n]+)\]:\s*(.+?)\s*$").expect("image definitions");
    let mut definitions = HashMap::new();
    for found in definition.captures_iter(&source) {
        if let Some((raw, _)) = destination(found[2].trim()) {
            definitions.insert(super::references::label(&found[1]), raw.to_string());
        }
    }
    let mut offset = 0;
    while let Some(found) = source[offset..].find("![") {
        let start = offset + found;
        offset = start + 2;
        if source.as_bytes()[..start]
            .iter()
            .rev()
            .take_while(|&&c| c == b'\\')
            .count()
            % 2
            != 0
        {
            continue;
        }
        let Some(close) = closing_bracket(&source, offset) else {
            continue;
        };
        let alt = &source[offset..close];
        offset = close + 1;
        let suffix = &source[offset..];
        if let Some(inner) = suffix.strip_prefix('(') {
            let inner = inner.trim_start_matches([' ', '\t', '\n', '\r']);
            if let Some((raw, tail)) = destination(inner) {
                if inline_tail(tail) {
                    result.push(reference(raw, markdown(raw), true));
                }
            }
        } else if let Some(inner) = suffix.strip_prefix('[') {
            if let Some(end) = inner.find(']') {
                let key = &inner[..end];
                if !key.contains('\n') {
                    if let Some(value) =
                        definitions.get(&super::references::label(if key.is_empty() {
                            alt
                        } else {
                            key
                        }))
                    {
                        result.push(reference(value, markdown(value), false));
                    }
                }
            }
        } else if let Some(value) = definitions.get(&super::references::label(alt)) {
            result.push(reference(value, markdown(value), false));
        }
    }
    result
}
fn closing_bracket(source: &str, start: usize) -> Option<usize> {
    let mut depth = 0;
    let mut escaped = false;
    for (offset, c) in source[start..].char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        match c {
            '\\' => escaped = true,
            '[' => depth += 1,
            ']' if depth == 0 => return Some(start + offset),
            ']' => depth -= 1,
            _ => (),
        }
    }
    None
}
fn destination(value: &str) -> Option<(&str, &str)> {
    if let Some(inner) = value.strip_prefix('<') {
        let mut escaped = false;
        for (at, c) in inner.char_indices() {
            if escaped {
                escaped = false;
                continue;
            }
            match c {
                '\\' => escaped = true,
                '>' => return Some((&inner[..at], &inner[at + 1..])),
                '\n' | '\r' | '<' => return None,
                _ => (),
            }
        }
        return None;
    }
    let mut depth = 0;
    let mut escaped = false;
    for (at, c) in value.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        match c {
            '\\' => escaped = true,
            '(' => depth += 1,
            ')' if depth == 0 => return Some((&value[..at], &value[at..])),
            ')' => depth -= 1,
            c if c.is_ascii_whitespace() => {
                return (depth == 0).then_some((&value[..at], &value[at..]))
            }
            c if c.is_control() => return None,
            _ => (),
        }
    }
    (depth == 0).then_some((value, ""))
}
fn inline_tail(tail: &str) -> bool {
    if tail.starts_with(')') {
        return true;
    }
    let rest = tail.trim_start_matches([' ', '\t', '\n', '\r']);
    if rest.starts_with(')') {
        return true;
    }
    let Some(quote @ ('\'' | '"' | '(')) = rest.chars().next() else {
        return false;
    };
    let closing = if quote == '(' { ')' } else { quote };
    let mut escaped = false;
    for (at, c) in rest[1..].char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if c == '\\' {
            escaped = true;
        } else if c == closing {
            return rest[at + 2..]
                .trim_start_matches([' ', '\t', '\n', '\r'])
                .starts_with(')');
        }
    }
    false
}
fn markdown(value: &str) -> String {
    let mut result = String::new();
    let mut at = 0;
    while at < value.len() {
        let tail = &value[at..];
        let c = tail.chars().next().unwrap();
        if c == '\\' {
            if let Some(next) = tail[1..].chars().next().filter(char::is_ascii_punctuation) {
                result.push(next);
                at += 2;
                continue;
            }
        } else if c == '&' {
            if let Some((decoded, length)) = entity(&tail[1..], false) {
                result.push_str(&decoded);
                at += length + 1;
                continue;
            }
        }
        result.push(c);
        at += c.len_utf8();
    }
    result
}

fn entities(value: &str, attribute: bool) -> String {
    let mut result = String::new();
    let mut at = 0;
    while at < value.len() {
        let tail = &value[at..];
        if let Some(inner) = tail.strip_prefix('&') {
            if let Some((decoded, length)) = entity(inner, attribute) {
                result.push_str(&decoded);
                at += length + 1;
                continue;
            }
        }
        let c = tail.chars().next().unwrap();
        result.push(c);
        at += c.len_utf8();
    }
    result
}
fn entity(value: &str, attribute: bool) -> Option<(String, usize)> {
    if let Some(mut digits) = value.strip_prefix('#') {
        let mut prefix = 1;
        let radix = if digits.starts_with(['x', 'X']) {
            digits = &digits[1..];
            prefix += 1;
            16
        } else {
            10
        };
        let length = digits.chars().take_while(|c| c.is_digit(radix)).count();
        if length == 0 {
            return None;
        }
        let terminated = digits.as_bytes().get(length) == Some(&b';');
        if !terminated && !attribute {
            return None;
        }
        let number = u32::from_str_radix(&digits[..length], radix).unwrap_or(u32::MAX);
        let character = match number {
            0 | 0xd800..=0xdfff | 0x110000..=u32::MAX => '\u{fffd}',
            0x80..=0x9f => markup5ever::data::C1_REPLACEMENTS[(number - 0x80) as usize]
                .unwrap_or_else(|| char::from_u32(number).unwrap()),
            _ => char::from_u32(number).unwrap(),
        };
        return Some((
            character.to_string(),
            prefix + length + usize::from(terminated),
        ));
    }
    let mut found = None;
    for (at, c) in value.char_indices() {
        if !c.is_ascii_alphanumeric() && c != ';' {
            break;
        }
        let length = at + 1;
        let Some(&(first, second)) = markup5ever::data::NAMED_ENTITIES.get(&value[..length]) else {
            break;
        };
        if first != 0 {
            found = Some((first, second, length));
        }
        if c == ';' {
            break;
        }
    }
    let (first, second, length) = found?;
    if !value[..length].ends_with(';')
        && (!attribute
            || value
                .as_bytes()
                .get(length)
                .is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'='))
    {
        return None;
    }
    let mut decoded = char::from_u32(first)?.to_string();
    if second != 0 {
        decoded.push(char::from_u32(second)?);
    }
    Some((decoded, length))
}
