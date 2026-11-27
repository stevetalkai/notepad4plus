use super::{
    commands::check_window,
    disk_state::{self, DiskState, DiskStatus, InspectDocument, PendingDiskRead},
    storage, DocumentFile, FileError, FileSessions,
};
use serde::Serialize;
use tauri::{State, WebviewWindow};

#[derive(Serialize)]
pub struct DiskPreview {
    pub ticket: String,
    pub document: DocumentFile,
}

#[cfg(test)]
pub(super) fn read_preview(
    state: &FileSessions,
    disk: &DiskState,
    id: &str,
) -> Result<DiskPreview, FileError> {
    read_preview_as(state, disk, id, None)
}
fn read_preview_as(
    state: &FileSessions,
    disk: &DiskState,
    id: &str,
    encoding: Option<&str>,
) -> Result<DiskPreview, FileError> {
    let previous = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?
        .get(id)
        .cloned()
        .ok_or_else(|| FileError::new("missingDocument", id))?;
    previous.require_safe_path()?;
    let (loaded, text) = storage::read_document(&previous.path, encoding)?;
    let records = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?;
    if !records.get(id).is_some_and(|record| {
        !record.path_uncertain && record.path == previous.path && record.version == previous.version
    }) {
        return Err(FileError::new("diskChangedAgain", id));
    }
    let ticket = uuid::Uuid::new_v4().to_string();
    let document = DocumentFile::from_record(id.into(), &loaded, text);
    disk.0
        .lock()
        .map_err(|_| FileError::new("state", "disk state unavailable"))?
        .previews
        .insert(
            id.into(),
            PendingDiskRead {
                ticket: ticket.clone(),
                previous,
                loaded,
            },
        );
    Ok(DiskPreview { ticket, document })
}

pub(super) fn accept_preview(
    state: &FileSessions,
    disk: &DiskState,
    id: &str,
    ticket: &str,
) -> Result<DocumentFile, FileError> {
    let (previous, loaded) = {
        let cache = disk
            .0
            .lock()
            .map_err(|_| FileError::new("state", "disk state unavailable"))?;
        let pending = cache
            .previews
            .get(id)
            .filter(|preview| preview.ticket == ticket)
            .ok_or_else(|| FileError::new("staleDiskPreview", id))?;
        (pending.previous.clone(), pending.loaded.clone())
    };
    let mut records = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?;
    if !records.get(id).is_some_and(|record| {
        !record.path_uncertain && record.path == previous.path && record.version == previous.version
    }) || storage::current_version(&loaded.path)?.as_deref() != Some(&loaded.version)
    {
        return Err(FileError::new("diskChangedAgain", id));
    }
    // Recheck the ticket after disk I/O, then commit only the native read's metadata.
    let mut cache = disk
        .0
        .lock()
        .map_err(|_| FileError::new("state", "disk state unavailable"))?;
    if cache
        .previews
        .get(id)
        .is_none_or(|pending| pending.ticket != ticket)
    {
        return Err(FileError::new("staleDiskPreview", id));
    }
    let result = DocumentFile::from_record(id.into(), &loaded, String::new());
    records.insert(id.into(), loaded);
    cache.previews.remove(id);
    Ok(result)
}

#[tauri::command(async)]
pub fn inspect_disk_documents(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    disk: State<'_, DiskState>,
    documents: Vec<InspectDocument>,
) -> Result<Vec<DiskStatus>, FileError> {
    check_window(&window)?;
    disk_state::inspect(&state, &disk, documents)
}

#[tauri::command(async)]
pub fn read_disk_document(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    disk: State<'_, DiskState>,
    id: String,
    encoding: Option<String>,
) -> Result<DiskPreview, FileError> {
    check_window(&window)?;
    read_preview_as(&state, &disk, &id, encoding.as_deref())
}

#[tauri::command(async)]
pub fn accept_disk_document(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    disk: State<'_, DiskState>,
    id: String,
    ticket: String,
) -> Result<DocumentFile, FileError> {
    check_window(&window)?;
    accept_preview(&state, &disk, &id, &ticket)
}
