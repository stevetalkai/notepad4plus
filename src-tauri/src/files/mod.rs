pub mod auto_save_commands;
#[cfg(test)]
mod auto_save_tests;
mod codec;
pub mod document_image;
pub(crate) mod preview_only;
pub use codec::decode as decode_file_bytes;
#[cfg(test)]
mod codec_tests;
pub mod commands;
pub mod disk_commands;
pub mod disk_state;
#[cfg(test)]
mod disk_tests;
pub mod drafts;
pub mod encoding_commands;
pub mod file_info_commands;
pub mod history_commands;
pub mod opened;
pub mod recent;
#[cfg(test)]
mod rename_save_tests;
pub mod reveal_commands;
pub mod saved_commands;
#[cfg(test)]
mod saved_tests;
pub mod session_commands;
pub mod session_store;
#[cfg(test)]
mod session_tests;
pub mod snapshot_commands;
pub mod snapshot_preferences;
#[cfg(test)]
mod snapshot_tests;
pub mod snapshots;
pub(crate) mod storage;
#[cfg(test)]
mod storage_tests;
pub mod stream;
pub mod stream_save;
#[cfg(test)]
mod stream_tests;

use serde::Serialize;
use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
    sync::{Arc, Mutex},
};

pub const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
pub const MAX_OPEN_DOCUMENTS: usize = 100;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileError {
    pub code: &'static str,
    pub detail: String,
}

impl FileError {
    pub fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Self {
            code,
            detail: detail.into(),
        }
    }
}

impl From<std::io::Error> for FileError {
    fn from(error: std::io::Error) -> Self {
        Self::new("io", error.to_string())
    }
}

#[derive(Clone, Debug)]
pub struct FileRecord {
    pub path: PathBuf,
    pub encoding: String,
    pub bom: bool,
    pub version: String,
    pub saved_text: Arc<str>,
    pub stream: Option<stream::Source>,
    // A rename moved a node, but its absolute location could not be safely confirmed.
    // Explicit Save As may select a new location; ordinary reads/writes must not use this path.
    pub path_uncertain: bool,
    pub path_uncertain_code: &'static str,
}

impl FileRecord {
    pub(crate) fn require_safe_path(&self) -> Result<(), FileError> {
        if self.path_uncertain {
            return Err(FileError::new(
                self.path_uncertain_code,
                "file location could not be confirmed after a workspace operation; choose Save As",
            ));
        }
        Ok(())
    }
}

#[derive(Default)]
pub struct FileSessions(
    pub Mutex<HashMap<String, FileRecord>>,
    pub Mutex<VecDeque<(String, PathBuf)>>,
);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentFile {
    pub id: String,
    pub path: String,
    pub name: String,
    pub text: String,
    pub encoding: String,
    pub bom: bool,
    pub version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stream_bytes: Option<u64>,
    /// A binary image shown only as a preview; its text is never saved.
    pub read_only_in_editor: bool,
}

impl DocumentFile {
    pub(crate) fn from_record(id: String, record: &FileRecord, text: String) -> Self {
        Self {
            id,
            path: record.path.to_string_lossy().into_owned(),
            name: record
                .path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            text,
            stream_bytes: record.stream.as_ref().map(|s| s.bytes),
            encoding: record.encoding.clone(),
            bom: record.bom,
            version: record.version.clone(),
            read_only_in_editor: preview_only::is_preview_only(&record.path),
        }
    }
}
