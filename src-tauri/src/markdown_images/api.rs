//! For native commands outside this crate that work on the images of a saved
//! Markdown document: its asset folder, image references, the image being
//! edited, and the record of where a hosted image came from.
use super::{commands, MarkdownImageState};
use crate::files::{FileError, FileSessions};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub use super::assets::{
    directory as asset_directory, directory_name as asset_directory_name, io_error,
    is_supported_name as is_supported_image_name, relative_path as asset_relative_path,
};
pub use super::sessions::UploadSource as EditSource;
pub use crate::markdown_preview::{image_references_in, local_path as local_image_path};

/// The saved path of an open document; an unsaved or changed document fails.
pub fn saved_document(app: &AppHandle, document_id: &str) -> Result<PathBuf, FileError> {
    commands::saved_document(&app.state::<FileSessions>(), document_id)
}

/// The original image of the open edit session (not the edited result).
pub fn edit_source(
    app: &AppHandle,
    session_id: &str,
    document_id: &str,
) -> Result<EditSource, FileError> {
    app.state::<MarkdownImageState>()
        .sessions
        .upload_source(session_id, document_id)
}

/// Whether the edit session is still the one that is open.
pub fn edit_session_current(app: &AppHandle, session_id: &str) -> bool {
    app.state::<MarkdownImageState>()
        .sessions
        .is_current(session_id)
}

/// Records which local image a hosted URL in this document replaced, so that
/// "Replace with Local Source Image" can restore it later.
pub fn record_hosted_source(
    app: &AppHandle,
    document: &Path,
    hosted_url: &str,
    local_markdown_url: &str,
    source_file: &Path,
) -> Result<(), FileError> {
    app.state::<MarkdownImageState>().sources()?.record(
        document,
        hosted_url,
        local_markdown_url,
        source_file,
    )
}
