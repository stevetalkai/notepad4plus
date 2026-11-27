// R15: "Show in File Manager" for an open document (fixed main
// EditorViewModel.swift:4552-4566 and 6755-6761, Finder → the system file
// manager). The renderer names the document by its opaque id, never a path.
use super::{commands::check_window, FileError, FileSessions};
use crate::workspace::{show_in_file_manager, ShowNodeMode};
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{State, WebviewWindow};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevealDocumentResult {
    pub mode: ShowNodeMode,
}

pub(super) fn document_location(files: &FileSessions, id: &str) -> Result<PathBuf, FileError> {
    let records = files
        .0
        .lock()
        .map_err(|_| FileError::new("documentChanged", "file session unavailable"))?;
    let record = records
        .get(id)
        .ok_or_else(|| FileError::new("fileRequired", "save the document first"))?;
    record.require_safe_path()?;
    Ok(record.path.clone())
}

/// The file must still be an ordinary file at the recorded location.
pub(super) fn existing_file(path: &Path) -> Result<(), FileError> {
    let metadata = std::fs::symlink_metadata(path).map_err(|_| missing(path))?;
    if metadata.is_file() || metadata.file_type().is_symlink() && path.is_file() {
        Ok(())
    } else {
        Err(missing(path))
    }
}

fn missing(path: &Path) -> FileError {
    FileError::new(
        "fileMissing",
        path.file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
    )
}

#[tauri::command(async)]
pub fn reveal_document(
    window: WebviewWindow,
    files: State<'_, FileSessions>,
    id: String,
) -> Result<RevealDocumentResult, FileError> {
    check_window(&window)?;
    let path = document_location(&files, &id)?;
    let recheck = || {
        if document_location(&files, &id)? != path {
            return Err(FileError::new("documentChanged", ""));
        }
        existing_file(&path)
    };
    recheck()?;
    let mode = show_in_file_manager(&path, false, &recheck)?;
    Ok(RevealDocumentResult { mode })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_existing_ordinary_files_can_be_revealed() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("note.txt");
        std::fs::write(&file, "x").unwrap();
        assert!(existing_file(&file).is_ok());
        let error = existing_file(&directory.path().join("gone.txt")).unwrap_err();
        assert_eq!(
            (error.code, error.detail.as_str()),
            ("fileMissing", "gone.txt")
        );
        assert_eq!(
            existing_file(directory.path()).unwrap_err().code,
            "fileMissing"
        );
        let sessions = FileSessions::default();
        assert_eq!(
            document_location(&sessions, "unknown").unwrap_err().code,
            "fileRequired"
        );
    }
}
