use super::{metadata, ClipboardError, ClipboardText};
#[cfg(not(target_os = "linux"))]
use super::{BLOCK_FORMAT, LEGACY_FORMAT};
#[cfg(not(target_os = "linux"))]
use clipboard_rs::{Clipboard, ClipboardContent, ClipboardContext, ContentFormat};

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct Snapshot {
    pub text: Option<String>,
    pub legacy: Option<Vec<u8>>,
    pub block: Option<Vec<u8>>,
}

#[cfg(any(not(target_os = "linux"), test))]
pub(super) trait Backend {
    fn snapshot(&self) -> Result<Snapshot, ClipboardError>;
    fn write(&self, request: &ClipboardText) -> Result<(), ClipboardError>;
}

#[cfg(not(target_os = "linux"))]
fn read_error() -> ClipboardError {
    ClipboardError::new("clipboardRead", "could not read clipboard text")
}

#[cfg(not(target_os = "linux"))]
fn native_text(
    context: &ClipboardContext,
    formats: &[String],
) -> Result<Option<String>, ClipboardError> {
    let _ = formats;
    if context.has(ContentFormat::Text) {
        context.get_text().map(Some).map_err(|_| read_error())
    } else {
        Ok(None)
    }
}

#[cfg(not(target_os = "linux"))]
impl Backend for ClipboardContext {
    fn snapshot(&self) -> Result<Snapshot, ClipboardError> {
        let formats = self.available_formats().map_err(|_| read_error())?;
        let text = native_text(self, &formats)?;
        if let Some(text) = &text {
            metadata::check_size(text)?;
        }
        let marker = |format: &str| {
            if formats.iter().any(|name| name == format) {
                self.get_buffer(format).map(Some).map_err(|_| read_error())
            } else {
                Ok(None)
            }
        };
        Ok(Snapshot {
            text,
            legacy: marker(LEGACY_FORMAT)?,
            block: marker(BLOCK_FORMAT)?,
        })
    }

    fn write(&self, request: &ClipboardText) -> Result<(), ClipboardError> {
        let mut contents = vec![ClipboardContent::Text(request.text.clone())];
        if let Some(rows) = request.column_block_line_count {
            contents.push(ClipboardContent::Other(
                LEGACY_FORMAT.to_owned(),
                rows.to_string().into_bytes(),
            ));
            let block = serde_json::to_vec(&metadata::block_metadata(&request.text, rows))
                .map_err(|_| ClipboardError::new("clipboardWrite", "could not encode row count"))?;
            contents.push(ClipboardContent::Other(BLOCK_FORMAT.to_owned(), block));
        }
        self.set(contents)
            .map_err(|_| ClipboardError::new("clipboardWrite", "could not write clipboard text"))
    }
}

#[cfg(any(not(target_os = "linux"), test))]
pub(super) fn stable_snapshot(backend: &impl Backend) -> Result<Snapshot, ClipboardError> {
    let snapshot = backend.snapshot()?;
    if snapshot != backend.snapshot()? {
        return Err(ClipboardError::new(
            "clipboardChanged",
            "clipboard changed while it was being read",
        ));
    }
    Ok(snapshot)
}

#[cfg(any(not(target_os = "linux"), test))]
pub(super) fn read(backend: &impl Backend) -> Result<ClipboardText, ClipboardError> {
    read_snapshot(stable_snapshot(backend)?)
}

pub(super) fn read_snapshot(snapshot: Snapshot) -> Result<ClipboardText, ClipboardError> {
    let text = snapshot.text.unwrap_or_default();
    metadata::check_size(&text)?;
    let column_block_line_count =
        metadata::read_rows(&text, snapshot.legacy.as_deref(), snapshot.block.as_deref());
    Ok(ClipboardText {
        text,
        column_block_line_count,
    })
}

#[cfg(any(not(target_os = "linux"), test))]
pub(super) fn write(
    backend: &impl Backend,
    request: &ClipboardText,
) -> Result<ClipboardText, ClipboardError> {
    metadata::validate_request(request)?;
    backend.write(request)?;
    // Some OS APIs can report success after only part of the requested formats
    // was written. Only acknowledge a copy after every required part is present.
    let snapshot = stable_snapshot(backend).map_err(|error| {
        if error.code == "clipboardChanged" {
            error
        } else {
            ClipboardError::new("clipboardWrite", "could not verify clipboard write")
        }
    })?;
    verify_write(&snapshot, request)?;
    Ok(request.clone())
}

pub(super) fn verify_write(
    snapshot: &Snapshot,
    request: &ClipboardText,
) -> Result<(), ClipboardError> {
    let matches = snapshot.text.as_deref() == Some(&request.text)
        && match request.column_block_line_count {
            Some(rows) => {
                metadata::read_rows(&request.text, snapshot.legacy.as_deref(), None) == Some(rows)
                    && snapshot.block.as_deref().and_then(metadata::parse_block)
                        == Some(metadata::block_metadata(&request.text, rows))
            }
            None => snapshot.legacy.is_none() && snapshot.block.is_none(),
        };
    if !matches {
        return Err(ClipboardError::new(
            "clipboardWrite",
            "clipboard write could not be verified",
        ));
    }
    Ok(())
}
