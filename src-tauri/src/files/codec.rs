use super::FileError;
use encoding_rs::{Encoding, BIG5, EUC_KR, GB18030, GBK, SHIFT_JIS, WINDOWS_1252};

#[derive(Debug)]
pub struct Decoded {
    pub text: String,
    pub encoding: String,
    pub bom: bool,
}

fn legacy_encoding(id: &str) -> Option<&'static Encoding> {
    match id {
        "windows-1252" => Some(WINDOWS_1252),
        "gbk" => Some(GBK),
        "gb18030" => Some(GB18030),
        "big5" => Some(BIG5),
        "shift-jis" => Some(SHIFT_JIS),
        "windows-949" => Some(EUC_KR),
        _ => None,
    }
}

pub fn supported_encoding(id: &str) -> bool {
    matches!(id, "utf-8" | "utf-16le" | "utf-16be" | "latin-1") || legacy_encoding(id).is_some()
}

fn signature(encoding: &str) -> &'static [u8] {
    match encoding {
        "utf-8" => &[0xef, 0xbb, 0xbf],
        "utf-16le" => &[0xff, 0xfe],
        "utf-16be" => &[0xfe, 0xff],
        _ => &[],
    }
}

pub fn has_bom(bytes: &[u8], encoding: &str) -> bool {
    let marker = signature(encoding);
    !marker.is_empty() && bytes.starts_with(marker)
}

fn decode_as(bytes: &[u8], encoding: &str) -> Result<Decoded, FileError> {
    let bom = has_bom(bytes, encoding);
    let body = if bom {
        &bytes[signature(encoding).len()..]
    } else {
        bytes
    };
    let invalid = || FileError::new("encoding", format!("invalid {encoding} sequence"));
    let text = match encoding {
        "utf-8" => std::str::from_utf8(body).map_err(|_| invalid())?.to_owned(),
        "utf-16le" | "utf-16be" => {
            if !body.len().is_multiple_of(2) {
                return Err(invalid());
            }
            let units = body.chunks_exact(2).map(|pair| {
                let pair = [pair[0], pair[1]];
                if encoding == "utf-16le" {
                    u16::from_le_bytes(pair)
                } else {
                    u16::from_be_bytes(pair)
                }
            });
            char::decode_utf16(units)
                .collect::<Result<String, _>>()
                .map_err(|_| invalid())?
        }
        "latin-1" => body.iter().map(|byte| char::from(*byte)).collect(),
        "ascii" if body.is_ascii() => std::str::from_utf8(body).unwrap().to_owned(),
        "ascii" => return Err(invalid()),
        _ => legacy_encoding(encoding)
            .ok_or_else(|| FileError::new("encoding", encoding))?
            .decode_without_bom_handling_and_without_replacement(body)
            .ok_or_else(invalid)?
            .into_owned(),
    };
    Ok(Decoded {
        text,
        encoding: encoding.into(),
        bom,
    })
}

// Same null-byte sample rule as main's TextEncodingDetector.
pub(super) fn likely_utf16(bytes: &[u8]) -> Option<&'static str> {
    let sample = &bytes[..bytes.len().min(512)];
    if sample.len() < 4 {
        return None;
    }
    let even = sample.iter().step_by(2).filter(|&&byte| byte == 0).count();
    let odd = sample
        .iter()
        .skip(1)
        .step_by(2)
        .filter(|&&byte| byte == 0)
        .count();
    let pairs = (sample.len() / 2).max(1);
    if odd > pairs / 3 && even < 2.max(odd / 8) {
        Some("utf-16le")
    } else if even > pairs / 3 && odd < 2.max(even / 8) {
        Some("utf-16be")
    } else {
        None
    }
}

pub fn decode(bytes: &[u8], forced: Option<&str>) -> Result<Decoded, FileError> {
    if let Some(encoding) = forced {
        return decode_as(bytes, encoding);
    }
    for encoding in ["utf-8", "utf-16le", "utf-16be"] {
        if has_bom(bytes, encoding) {
            return decode_as(bytes, encoding);
        }
    }
    if let Some(encoding) = likely_utf16(bytes) {
        return decode_as(bytes, encoding);
    }
    if bytes.contains(&0) {
        return Err(FileError::new("binary", "NUL bytes in a non-UTF-16 file"));
    }
    if let Ok(decoded) = decode_as(bytes, "utf-8") {
        return Ok(decoded);
    }
    if bytes.len() > 256 * 1024 {
        let sample = &bytes[..256 * 1024];
        if !sample.is_ascii() {
            if let Ok(decoded) = decode_as(bytes, guess_legacy(sample)) {
                return Ok(decoded);
            }
        }
    }
    let id = guess_legacy(bytes);
    decode_as(bytes, id)
        .or_else(|_| decode_as(bytes, "windows-1252"))
        .or_else(|_| decode_as(bytes, "latin-1"))
}

pub(super) fn guess_legacy(bytes: &[u8]) -> &'static str {
    let mut detector = chardetng::EncodingDetector::new();
    detector.feed(bytes, true);
    let guess = detector.guess(None, false);
    if guess == GBK || guess == GB18030 {
        if bytes.windows(4).any(|quad| {
            (0x81..=0xfe).contains(&quad[0])
                && quad[1].is_ascii_digit()
                && (0x81..=0xfe).contains(&quad[2])
                && quad[3].is_ascii_digit()
        }) {
            "gb18030"
        } else {
            "gbk"
        }
    } else if guess == BIG5 {
        "big5"
    } else if guess == SHIFT_JIS {
        "shift-jis"
    } else if guess == EUC_KR {
        "windows-949"
    } else {
        "windows-1252"
    }
}

pub fn encode(text: &str, encoding: &str, bom: bool) -> Result<Vec<u8>, FileError> {
    let unrepresentable = || FileError::new("unrepresentable", encoding);
    let mut bytes = if bom {
        signature(encoding).to_vec()
    } else {
        vec![]
    };
    match encoding {
        "utf-8" => bytes.extend_from_slice(text.as_bytes()),
        "utf-16le" | "utf-16be" => {
            for unit in text.encode_utf16() {
                bytes.extend_from_slice(&if encoding == "utf-16le" {
                    unit.to_le_bytes()
                } else {
                    unit.to_be_bytes()
                });
            }
        }
        "latin-1" | "ascii" => {
            let maximum = if encoding == "ascii" { 127 } else { 255 };
            for character in text.chars() {
                if character as u32 > maximum {
                    return Err(unrepresentable());
                }
                bytes.push(character as u8);
            }
        }
        _ => {
            let codec =
                legacy_encoding(encoding).ok_or_else(|| FileError::new("encoding", encoding))?;
            let (encoded, _, errors) = codec.encode(text);
            if errors {
                return Err(unrepresentable());
            }
            // Some legacy mappings encode a different character without reporting an error.
            if codec
                .decode_without_bom_handling_and_without_replacement(&encoded)
                .as_deref()
                != Some(text)
            {
                return Err(unrepresentable());
            }
            bytes.extend_from_slice(&encoded);
        }
    }
    Ok(bytes)
}
