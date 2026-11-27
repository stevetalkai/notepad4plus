use super::ClipboardError;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum TextEncoding {
    Utf8,
    Latin1,
}

fn plain_utf8(format: &str) -> Option<bool> {
    let mut parts = format.split(';');
    if !parts.next()?.trim().eq_ignore_ascii_case("text/plain") {
        return None;
    }
    let mut explicit_utf8 = false;
    for part in parts {
        if let Some((key, value)) = part.split_once('=') {
            if key.trim().eq_ignore_ascii_case("charset") {
                let value = value.trim().trim_matches('"');
                if !value.eq_ignore_ascii_case("utf-8") && !value.eq_ignore_ascii_case("utf8") {
                    return None;
                }
                explicit_utf8 = true;
            }
        }
    }
    Some(explicit_utf8)
}

pub(super) fn select(formats: &[String], x11: bool) -> Option<(&str, TextEncoding)> {
    let utf8 = formats
        .iter()
        .find(|format| format.as_str() == "UTF8_STRING")
        .or_else(|| {
            formats
                .iter()
                .find(|format| plain_utf8(format) == Some(true))
        })
        .or_else(|| {
            formats
                .iter()
                .find(|format| plain_utf8(format) == Some(false))
        });
    if let Some(format) = utf8 {
        return Some((format, TextEncoding::Utf8));
    }
    if x11 {
        return formats
            .iter()
            .find(|format| format.as_str() == "STRING")
            .map(|format| (format.as_str(), TextEncoding::Latin1));
    }
    None
}

pub(super) fn decode(bytes: Vec<u8>, encoding: TextEncoding) -> Result<String, ClipboardError> {
    match encoding {
        TextEncoding::Utf8 => String::from_utf8(bytes)
            .map_err(|_| ClipboardError::new("clipboardRead", "clipboard text is not valid UTF-8")),
        // ICCCM STRING uses ISO Latin-1. UTF8_STRING is preferred whenever offered.
        TextEncoding::Latin1 => Ok(bytes.into_iter().map(char::from).collect()),
    }
}

pub(super) fn latin1(text: &str) -> Option<Vec<u8>> {
    text.chars()
        .map(|character| u8::try_from(u32::from(character)).ok())
        .collect()
}
