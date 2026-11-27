use super::{metadata, text_formats, ClipboardError, ClipboardText, BLOCK_FORMAT, LEGACY_FORMAT};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

pub(super) const UTF8_FORMAT: &str = "text/plain;charset=utf-8";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum DisplayBackend {
    Wayland,
    X11,
}

impl DisplayBackend {
    pub fn from_type_name(name: &str) -> Result<Self, ClipboardError> {
        match name {
            "GdkWaylandDisplay" => Ok(Self::Wayland),
            "GdkX11Display" => Ok(Self::X11),
            _ => Err(ClipboardError::new(
                "clipboardUnavailable",
                "the window display does not support clipboard access",
            )),
        }
    }
}

/// The callback owns the lease until the native transfer finishes or its
/// requestor is detached and queued native events are consumed after timeout.
/// Another command cannot consume an old response as its own request's result.
#[derive(Clone)]
pub(super) struct OperationLease(Arc<LeaseInner>);

struct LeaseInner {
    busy: Arc<AtomicBool>,
}

impl OperationLease {
    pub fn acquire(busy: Arc<AtomicBool>) -> Result<Self, ClipboardError> {
        busy.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| {
                ClipboardError::new(
                    "clipboardUnavailable",
                    "a clipboard operation is in progress",
                )
            })?;
        Ok(Self(Arc::new(LeaseInner { busy })))
    }

    pub fn is_active(&self) -> bool {
        self.0.busy.load(Ordering::Acquire)
    }
}

impl Drop for LeaseInner {
    fn drop(&mut self) {
        self.busy.store(false, Ordering::Release);
    }
}

pub(super) struct OfferedData {
    pub format: &'static str,
    pub bytes: Arc<[u8]>,
}

pub(super) fn offered_data(request: &ClipboardText) -> Result<Vec<OfferedData>, ClipboardError> {
    metadata::validate_request(request)?;
    let text: Arc<[u8]> = Arc::from(request.text.as_bytes());
    let mut data: Vec<_> = ["UTF8_STRING", UTF8_FORMAT, "text/plain"]
        .into_iter()
        .map(|format| OfferedData {
            format,
            bytes: text.clone(),
        })
        .collect();
    if let Some(bytes) = text_formats::latin1(&request.text) {
        data.push(OfferedData {
            format: "STRING",
            bytes: Arc::from(bytes),
        });
    }
    if let Some(rows) = request.column_block_line_count {
        data.push(OfferedData {
            format: LEGACY_FORMAT,
            bytes: Arc::from(rows.to_string().into_bytes()),
        });
        data.push(OfferedData {
            format: BLOCK_FORMAT,
            bytes: Arc::from(
                serde_json::to_vec(&metadata::block_metadata(&request.text, rows)).map_err(
                    |_| ClipboardError::new("clipboardWrite", "could not encode row count"),
                )?,
            ),
        });
    }
    Ok(data)
}

pub(super) fn check_transfer_length(length: i32, maximum: usize) -> Result<usize, ClipboardError> {
    let length = usize::try_from(length)
        .map_err(|_| ClipboardError::new("clipboardRead", "clipboard transfer failed"))?;
    if length > maximum {
        return Err(ClipboardError::new(
            "clipboardTooLarge",
            "clipboard data exceeds the allowed size",
        ));
    }
    Ok(length)
}

/// A marker that is too large is malformed metadata, not text. Keep its
/// presence as an empty marker so an invalid hash marker cannot fall back to
/// an unrelated legacy row count.
pub(super) fn marker_result(
    result: Result<Vec<u8>, ClipboardError>,
) -> Result<Vec<u8>, ClipboardError> {
    match result {
        Err(error) if error.code == "clipboardTooLarge" => Ok(Vec::new()),
        other => other,
    }
}
