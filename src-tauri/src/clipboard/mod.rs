pub mod commands;
mod image_read;
mod image_write;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(any(target_os = "linux", test))]
mod linux_data;
#[cfg(target_os = "linux")]
mod linux_reply;
mod metadata;
mod storage;
#[cfg(test)]
mod tests;
#[cfg(any(target_os = "linux", test))]
mod text_formats;

#[cfg(not(target_os = "linux"))]
use clipboard_rs::ClipboardContext;
use serde::{Deserialize, Serialize};
#[cfg(not(target_os = "linux"))]
use std::sync::Mutex;

pub use image_read::read_image;
pub use image_write::write_image;

pub const MAX_CLIPBOARD_BYTES: usize = 64 * 1024 * 1024;
const LEGACY_FORMAT: &str = "com.yyl.notePadPlusPlusPlus.columnBlockLineCount";
const BLOCK_FORMAT: &str = "application/x-notepad-column-block-v1";

/// Created only by an explicit copy or paste action. Keeping the context alive
/// also retains the X11 selection owner while the application is running.
#[derive(Default)]
#[cfg(not(target_os = "linux"))]
pub struct NativeClipboard(Mutex<Option<ClipboardContext>>);

/// GTK retains the selection callback on Linux. This lease prevents two user
/// operations from mixing a text response with another operation's metadata.
#[derive(Default)]
#[cfg(target_os = "linux")]
pub struct NativeClipboard(std::sync::Arc<std::sync::atomic::AtomicBool>);

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClipboardText {
    pub text: String,
    #[serde(default)]
    pub column_block_line_count: Option<u32>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardError {
    pub code: &'static str,
    pub detail: &'static str,
}

impl ClipboardError {
    fn new(code: &'static str, detail: &'static str) -> Self {
        Self { code, detail }
    }
}
