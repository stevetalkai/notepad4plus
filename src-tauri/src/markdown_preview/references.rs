// Rules from fixed main MarkdownLocalImageReferences.swift: these intentionally
// differ from the narrower PicGo migration parser. No general Markdown rewrite.
use regex::Regex;
use std::{
    collections::BTreeMap,
    ffi::OsString,
    path::{Component, Path, PathBuf},
};

fn trim(value: &str) -> &str {
    value.trim_matches(|c: char| c.is_whitespace() || c == '\u{200b}')
}
pub(super) fn label(value: &str) -> String {
    let value = trim(value)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    icu_normalizer::ComposingNormalizer::new_nfc()
        .normalize(&value)
        .into_owned()
}
fn destination(value: &str) -> Option<String> {
    let value = trim(value);
    let token = if let Some(value) = value.strip_prefix('<') {
        trim(value.split_once('>')?.0)
    } else {
        value.split_whitespace().next()?
    };
    (!token.is_empty()).then(|| token.to_string())
}
pub(super) fn without_code(source: &str) -> String {
    let mut fence = None;
    let mut lines = Vec::new();
    for line in source.split('\n') {
        // Foundation .whitespaces differs from .whitespacesAndNewlines: CR is
        // deliberately retained, and U+200B is a space in the fixed source.
        let line_trimmed = line.trim_matches(spaces);
        if let Some((character, length)) = fence {
            let count = line_trimmed.chars().take_while(|&c| c == character).count();
            if count >= length && line_trimmed[count..].trim_matches(spaces).is_empty() {
                fence = None;
            }
            lines.push("");
            continue;
        }
        if let Some(character @ ('`' | '~')) = line_trimmed.chars().next() {
            let count = line_trimmed.chars().take_while(|&c| c == character).count();
            if count >= 3 {
                fence = Some((character, count));
                lines.push("");
                continue;
            }
        }
        lines.push(line);
    }
    let source = lines.join("\n");
    let bytes = source.as_bytes();
    let mut output = String::new();
    let mut offset = 0;
    let mut copied = 0;
    while offset < bytes.len() {
        let closing = if source[offset..].starts_with("<!--") {
            source[offset + 4..]
                .find("-->")
                .map(|at| offset + 4 + at + 3)
        } else if bytes[offset] == b'`' && (offset == 0 || bytes[offset - 1] != b'`') {
            let length = bytes[offset..].iter().take_while(|&&c| c == b'`').count();
            let mut next = offset + length;
            let mut found = None;
            while next < bytes.len() {
                if bytes[next] == b'`' {
                    let count = bytes[next..].iter().take_while(|&&c| c == b'`').count();
                    if count == length {
                        found = Some(next + count);
                        break;
                    }
                    next += count;
                } else {
                    next += 1;
                }
            }
            found
        } else {
            None
        };
        if let Some(end) = closing {
            output.push_str(&source[copied..offset]);
            offset = end;
            copied = end;
        } else {
            // Only inspect ASCII starts, but keep offsets on UTF-8 boundaries.
            offset += source[offset..]
                .chars()
                .next()
                .expect("remaining character")
                .len_utf8();
        }
    }
    output.push_str(&source[copied..]);
    output
}
fn spaces(c: char) -> bool {
    matches!(
        c,
        '\t' | ' ' | '\u{00a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200b}' | '\u{202f}' | '\u{205f}' | '\u{3000}'
    )
}

pub(super) fn image_references(source: &str) -> Vec<String> {
    image_references_in(source, false)
}
/// Asset cleanup stays conservative like the fixed source: examples in code
/// and escaped images still keep their files.
pub fn image_references_in(source: &str, include_code: bool) -> Vec<String> {
    let source = if include_code {
        source.to_string()
    } else {
        without_code(source)
    };
    let unescaped = |text: &str, offset: usize| include_code || unescaped(text, offset);
    let mut result = Vec::new();
    let html =
        Regex::new(r#"(?i)<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']"#).expect("image src pattern");
    result.extend(html.captures_iter(&source).map(|c| c[1].to_string()));
    let inline = Regex::new(r"!\[[^\]\n]*\]\(([^)\n]+)\)").expect("inline image pattern");
    for found in inline.captures_iter(&source) {
        if unescaped(&source, found.get(0).unwrap().start()) {
            if let Some(value) = destination(&found[1]) {
                result.push(value);
            }
        }
    }
    let mut definitions = BTreeMap::new();
    let regex = Regex::new(r"(?m)^\s{0,3}\[([^\]\n]+)\]:\s*(.+?)\s*$").expect("definition pattern");
    for found in regex.captures_iter(&source) {
        if let Some(value) = destination(&found[2]) {
            definitions.insert(label(&found[1]), value);
        }
    }
    let explicit = Regex::new(r"!\[([^\]\n]+)\]\[([^\]\n]*)\]").expect("reference pattern");
    for found in explicit.captures_iter(&source) {
        if !unescaped(&source, found.get(0).unwrap().start()) {
            continue;
        }
        let key = if found[2].is_empty() {
            &found[1]
        } else {
            &found[2]
        };
        if let Some(value) = definitions.get(&label(key)) {
            result.push(value.clone());
        }
    }
    let shortcut = Regex::new(r"!\[([^\]\n]+)\]").expect("shortcut pattern");
    for found in shortcut.captures_iter(&source) {
        let whole = found.get(0).unwrap();
        if !unescaped(&source, whole.start())
            || source
                .as_bytes()
                .get(whole.end())
                .is_some_and(|c| *c == b'[' || *c == b'(')
        {
            continue;
        }
        if let Some(value) = definitions.get(&label(&found[1])) {
            result.push(value.clone());
        }
    }
    result
}
fn unescaped(text: &str, offset: usize) -> bool {
    offset == 0 || text.as_bytes()[offset - 1] != b'\\'
}
fn decode(value: &str) -> Option<OsString> {
    let bytes = value.as_bytes();
    let mut output = Vec::new();
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] == b'%' && at + 2 < bytes.len() {
            let hi = (bytes[at + 1] as char).to_digit(16);
            let lo = (bytes[at + 2] as char).to_digit(16);
            if let (Some(hi), Some(lo)) = (hi, lo) {
                output.push((hi * 16 + lo) as u8);
                at += 3;
                continue;
            }
        }
        output.push(bytes[at]);
        at += 1;
    }
    if output.contains(&0) {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStringExt;
        Some(OsString::from_vec(output))
    }
    #[cfg(not(unix))]
    {
        String::from_utf8(output).ok().map(OsString::from)
    }
}
fn normalize(path: &Path) -> Option<PathBuf> {
    let mut result = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => (),
            Component::ParentDir => {
                if !matches!(result.components().next_back(), Some(Component::Normal(_))) {
                    return None;
                }
                result.pop();
            }
            _ => result.push(part.as_os_str()),
        }
    }
    result.is_absolute().then_some(result)
}
pub fn local_path(reference: &str, directory: &Path) -> Option<PathBuf> {
    let value = trim(reference);
    if value.is_empty() || value.starts_with('#') || value.starts_with("//") {
        return None;
    }
    if value.to_ascii_lowercase().starts_with("file:") {
        let mut url = reqwest::Url::parse(value).ok()?;
        if url
            .host_str()
            .is_some_and(|host| !host.is_empty() && host != "localhost")
        {
            return None;
        }
        url.set_fragment(None);
        url.set_query(None);
        return normalize(&url.to_file_path().ok()?);
    }
    #[cfg(windows)]
    let drive = value.as_bytes().get(1) == Some(&b':') && value.as_bytes()[0].is_ascii_alphabetic();
    #[cfg(not(windows))]
    let drive = false;
    if !drive && reqwest::Url::parse(value).is_ok() {
        return None;
    }
    let value = value.split_once('#').map_or(value, |x| x.0);
    let value = value.split_once('?').map_or(value, |x| x.0);
    let value = PathBuf::from(decode(value)?);
    normalize(&if value.is_absolute() {
        value
    } else {
        directory.join(value)
    })
}
pub(super) fn fragment(reference: &str) -> &str {
    reference.find('#').map_or("", |at| &reference[at..])
}
