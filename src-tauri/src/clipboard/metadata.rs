use super::{ClipboardError, ClipboardText, MAX_CLIPBOARD_BYTES};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct BlockMetadata {
    pub version: u8,
    pub rows: u32,
    pub text_hash: String,
}

pub(super) fn check_size(text: &str) -> Result<(), ClipboardError> {
    if text.len() > MAX_CLIPBOARD_BYTES {
        return Err(ClipboardError::new(
            "clipboardTooLarge",
            "clipboard text exceeds 64 MiB",
        ));
    }
    Ok(())
}

pub(super) fn valid_rows(text: &str, rows: u32) -> bool {
    if rows < 2 || text.is_empty() {
        return false;
    }
    let mut count = 1_u32;
    let mut previous_cr = false;
    for byte in text.bytes() {
        if byte == b'\r' || (byte == b'\n' && !previous_cr) {
            count += 1;
        }
        previous_cr = byte == b'\r';
    }
    count == rows
        || (count.saturating_sub(1) == rows && (text.ends_with('\n') || text.ends_with('\r')))
}

pub(super) fn block_metadata(text: &str, rows: u32) -> BlockMetadata {
    BlockMetadata {
        version: 1,
        rows,
        text_hash: format!("{:x}", Sha256::digest(text.as_bytes())),
    }
}

// Windows may allocate more bytes than the requested custom-format buffer.
fn marker_bytes(bytes: &[u8]) -> Option<&[u8]> {
    if bytes.len() > 1024 {
        return None;
    }
    let mut bytes = bytes;
    while bytes.last() == Some(&0) {
        bytes = &bytes[..bytes.len() - 1];
    }
    Some(bytes.trim_ascii_end())
}

pub(super) fn parse_block(bytes: &[u8]) -> Option<BlockMetadata> {
    serde_json::from_slice(marker_bytes(bytes)?).ok()
}

pub(super) fn read_rows(text: &str, legacy: Option<&[u8]>, block: Option<&[u8]>) -> Option<u32> {
    if let Some(bytes) = block {
        let metadata = parse_block(bytes)?;
        return (metadata.version == 1
            && valid_rows(text, metadata.rows)
            && metadata == block_metadata(text, metadata.rows))
        .then_some(metadata.rows);
    }
    let bytes = marker_bytes(legacy?)?;
    let value = std::str::from_utf8(bytes).ok()?.trim_matches('\0').trim();
    let rows = value.parse().ok()?;
    valid_rows(text, rows).then_some(rows)
}

pub(super) fn validate_request(request: &ClipboardText) -> Result<(), ClipboardError> {
    check_size(&request.text)?;
    if request.text.is_empty() {
        return Err(ClipboardError::new(
            "clipboardWrite",
            "empty text cannot replace the clipboard",
        ));
    }
    if request
        .column_block_line_count
        .is_some_and(|rows| !valid_rows(&request.text, rows))
    {
        return Err(ClipboardError::new(
            "clipboardWrite",
            "column block row count does not match text",
        ));
    }
    Ok(())
}
