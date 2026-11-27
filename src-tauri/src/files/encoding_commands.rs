use super::{commands::check_window, storage, DocumentFile, FileError, FileSessions};
use tauri::{State, WebviewWindow};

#[tauri::command(async)]
pub fn redecode_document(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    id: String,
    encoding: String,
) -> Result<DocumentFile, FileError> {
    check_window(&window)?;
    redecode(&state, &id, &encoding)
}

pub(super) fn redecode(
    state: &FileSessions,
    id: &str,
    encoding: &str,
) -> Result<DocumentFile, FileError> {
    let previous = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?
        .get(id)
        .cloned()
        .ok_or_else(|| FileError::new("missingDocument", id))?;
    previous.require_safe_path()?;
    // Reads the disk with the chosen decoder; never writes or changes its bytes.
    let (record, text) = storage::read_document(&previous.path, Some(encoding))?;
    let mut records = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?;
    if !records.get(id).is_some_and(|current| {
        !current.path_uncertain
            && current.path == previous.path
            && current.version == previous.version
    }) {
        return Err(FileError::new(
            "externalChange",
            previous.path.to_string_lossy(),
        ));
    }
    let document = DocumentFile::from_record(id.into(), &record, text);
    records.insert(id.into(), record);
    Ok(document)
}
