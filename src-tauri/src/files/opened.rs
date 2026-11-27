use super::{storage, DocumentFile, FileError, FileRecord, FileSessions};
use std::path::PathBuf;

pub(crate) fn register(
    state: &FileSessions,
    record: FileRecord,
    text: String,
) -> Result<DocumentFile, FileError> {
    let mut records = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?;
    if let Some((id, current)) = records
        .iter()
        .find(|(_, current)| current.path == record.path)
    {
        // Reopening activates the existing model. Accepting a disk reload is separate.
        return Ok(DocumentFile::from_record(id.clone(), current, text));
    }
    // Pending open replies also own records. The document session enforces
    // the visible-tab limit after preparing the new model, then releases an
    // eligible old tab (or rejects and releases this new record).
    let id = uuid::Uuid::new_v4().to_string();
    let document = DocumentFile::from_record(id.clone(), &record, text);
    records.insert(id, record);
    Ok(document)
}

pub fn register_bytes(
    state: &FileSessions,
    path: PathBuf,
    bytes: &[u8],
) -> Result<DocumentFile, FileError> {
    let (record, text) = storage::document_from_bytes(path, bytes, None)?;
    register(state, record, text)
}
