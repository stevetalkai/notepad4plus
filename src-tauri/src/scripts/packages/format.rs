use super::models::{IncomingPackage, OutgoingPackage, ScriptPackageCandidate, ScriptPayload};
use crate::{
    files::FileError,
    scripts::library::{PluginCategory, StoredPlugin},
};
use chrono::{DateTime, SecondsFormat, Utc};
use serde_json::Value;
use std::{borrow::Cow, io::Write, time::SystemTime};

pub(super) const MAX_PACKAGE_BYTES: usize = 64 * 1024 * 1024;

pub(super) fn decode(bytes: &[u8], file_name: String) -> Result<ScriptPackageCandidate, FileError> {
    if bytes.len() > MAX_PACKAGE_BYTES {
        return Err(too_large());
    }
    let text = json_text(bytes)?;
    let value: Value = serde_json::from_str(&text).map_err(invalid)?;
    if value.get("kind").and_then(Value::as_str) == Some("pipeline") {
        return Err(unsupported());
    }
    let package: IncomingPackage = serde_json::from_value(value).map_err(invalid)?;
    if package.kind != "script" {
        return Err(invalid("unknown package kind"));
    }
    let schema_version = integer_schema(&package.schema_version)?;
    validate_date(&package.exported_at)?;
    let payload = package.script.ok_or_else(unsupported)?;
    Ok(ScriptPackageCandidate {
        file_name,
        name: payload.name,
        summary: payload.summary,
        source: payload.source,
        category_raw_value: payload.category_raw_value,
        schema_version,
        exported_at: package.exported_at,
    })
}

fn integer_schema(number: &serde_json::Number) -> Result<i64, FileError> {
    if let Some(number) = number.as_i64() {
        return Ok(number);
    }
    // Foundation's Int decoding accepts integral JSON decimal/exponent representations.
    let number = number
        .as_f64()
        .ok_or_else(|| invalid("integer schemaVersion required"))?;
    if number.is_finite()
        && number.fract() == 0.0
        && number >= i64::MIN as f64
        && number < -(i64::MIN as f64)
    {
        Ok(number as i64)
    } else {
        Err(invalid("integer schemaVersion outside supported range"))
    }
}

fn validate_date(value: &str) -> Result<(), FileError> {
    // Main also accepts an ISO offset without its colon. Preserve the actual incoming
    // spelling in the candidate; normalize only the value sent to the date validator.
    let bytes = value.as_bytes();
    let normalized = if bytes.len() >= 24 {
        let start = bytes.len() - 5;
        if matches!(bytes[start], b'+' | b'-') && bytes[start + 1..].iter().all(u8::is_ascii_digit)
        {
            Cow::Owned(format!(
                "{}:{}",
                &value[..bytes.len() - 2],
                &value[bytes.len() - 2..]
            ))
        } else {
            Cow::Borrowed(value)
        }
    } else {
        Cow::Borrowed(value)
    };
    // This rejects nonexistent calendar days. Host Foundation normalizes some such
    // dates (for example February 30); this is an explicit platform validity check.
    DateTime::parse_from_rfc3339(&normalized)
        .map(|_| ())
        .map_err(invalid)
}

pub(super) fn encode(plugin: &StoredPlugin, exported_at: SystemTime) -> Result<Vec<u8>, FileError> {
    let package = OutgoingPackage {
        exported_at: DateTime::<Utc>::from(exported_at).to_rfc3339_opts(SecondsFormat::Secs, true),
        kind: "script",
        schema_version: 1,
        script: ScriptPayload {
            category_raw_value: match plugin.category {
                PluginCategory::General => "general",
                PluginCategory::Extract => "extract",
                PluginCategory::EncodeDecode => "encodeDecode",
                PluginCategory::NamingStyle => "namingStyle",
                PluginCategory::CjkTypography => "cjkTypography",
                PluginCategory::LineOps => "lineOps",
                PluginCategory::Markdown => "markdown",
            }
            .into(),
            name: plugin.name.clone(),
            source: plugin.source.clone(),
            summary: plugin.summary.clone(),
        },
    };
    let mut output = LimitedOutput {
        bytes: Vec::new(),
        exceeded: false,
    };
    let result = serde_json::to_writer_pretty(&mut output, &package);
    if output.exceeded {
        return Err(too_large());
    }
    result.map_err(invalid)?;
    Ok(output.bytes)
}

struct LimitedOutput {
    bytes: Vec<u8>,
    exceeded: bool,
}

impl Write for LimitedOutput {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        if bytes.len() > MAX_PACKAGE_BYTES - self.bytes.len() {
            self.exceeded = true;
            return Err(std::io::Error::other("package byte limit"));
        }
        self.bytes.extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn json_text(bytes: &[u8]) -> Result<Cow<'_, str>, FileError> {
    if let Some(bytes) = bytes.strip_prefix(b"\xef\xbb\xbf") {
        return std::str::from_utf8(bytes)
            .map(Cow::Borrowed)
            .map_err(invalid);
    }
    if let Some(bytes) = bytes.strip_prefix(b"\x00\x00\xfe\xff") {
        return utf32(bytes, false).map(Cow::Owned);
    }
    // UTF-32 LE is additional platform support; the host main oracle rejects its BOM.
    if let Some(bytes) = bytes.strip_prefix(b"\xff\xfe\x00\x00") {
        return utf32(bytes, true).map(Cow::Owned);
    }
    let encoded = if let Some(bytes) = bytes.strip_prefix(b"\xff\xfe") {
        Some((bytes, encoding_rs::UTF_16LE))
    } else {
        bytes
            .strip_prefix(b"\xfe\xff")
            .map(|bytes| (bytes, encoding_rs::UTF_16BE))
    };
    if let Some((bytes, encoding)) = encoded {
        let (text, errors) = encoding.decode_without_bom_handling(bytes);
        if errors {
            return Err(invalid("invalid UTF-16 package encoding"));
        }
        return Ok(text);
    }
    std::str::from_utf8(bytes)
        .map(Cow::Borrowed)
        .map_err(invalid)
}

fn utf32(bytes: &[u8], little_endian: bool) -> Result<String, FileError> {
    if !bytes.len().is_multiple_of(4) {
        return Err(invalid("invalid UTF-32 package length"));
    }
    let mut text = String::with_capacity(bytes.len());
    for bytes in bytes.chunks_exact(4) {
        let value: [u8; 4] = bytes.try_into().expect("four-byte chunk");
        let scalar = if little_endian {
            u32::from_le_bytes(value)
        } else {
            u32::from_be_bytes(value)
        };
        text.push(char::from_u32(scalar).ok_or_else(|| invalid("invalid UTF-32 scalar"))?);
    }
    Ok(text)
}

fn invalid(detail: impl ToString) -> FileError {
    FileError::new("scriptPackageInvalid", detail.to_string())
}
fn unsupported() -> FileError {
    FileError::new(
        "scriptPackageUnsupported",
        "ordinary script package required",
    )
}
pub(super) fn too_large() -> FileError {
    FileError::new("scriptPackageTooLarge", "package exceeds 64 MiB")
}
