use super::{commands::check_window, DocumentFile, FileError, FileSessions};
use tauri::{State, WebviewWindow};

pub(super) fn read_saved(
    state: &FileSessions,
    id: &str,
    version: &str,
    encoding: &str,
) -> Result<DocumentFile, FileError> {
    let records = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?;
    let record = records
        .get(id)
        .ok_or_else(|| FileError::new("missingDocument", id))?;
    if record.version != version || record.encoding != encoding {
        return Err(FileError::new("documentChanged", id));
    }
    if record.stream.is_some() {
        return Err(FileError::new("largeFileAction", id));
    }
    // This text belongs to the last accepted read or successful save. Reading
    // the current disk here would silently replace main's savedText baseline.
    Ok(DocumentFile::from_record(
        id.into(),
        record,
        record.saved_text.to_string(),
    ))
}

#[tauri::command(async)]
pub fn read_saved_document(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    id: String,
    version: String,
    encoding: String,
) -> Result<DocumentFile, FileError> {
    check_window(&window)?;
    read_saved(&state, &id, &version, &encoding)
}
