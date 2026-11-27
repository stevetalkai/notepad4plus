//! For export commands outside this crate: the saved path of a document, the
//! save panel, atomic writes and the result the renderer expects.
use super::commands;
use crate::files::{FileError, FileSessions};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, WebviewWindow};

pub use super::commands::ExportResult;
pub use super::files::{suggested_name, write_atomic};

/// A wrapping app can manage its own page decoration for rendered PDF and image exports.
pub struct ExportPageDecorator(pub fn(String) -> String);

/// The saved path of an open document, if it has a safe one.
pub fn document_path(app: &AppHandle, document_id: &str) -> Option<PathBuf> {
    commands::document_path(&app.state::<FileSessions>(), document_id)
}

/// The save panel used by every export: one filter, an optional start folder.
pub async fn pick_save_file(
    app: &AppHandle,
    window: &WebviewWindow,
    title: String,
    file_name: String,
    filter: (&str, &str),
    directory: Option<&Path>,
) -> Result<Option<PathBuf>, FileError> {
    super::pdf::pick_save_file(app, window, title, file_name, filter, directory).await
}
