use super::{
    commands::check_window, snapshots::FileSnapshots, storage, DocumentFile, FileError,
    FileSessions,
};
use serde::{Deserialize, Serialize};
use std::sync::TryLockError;
use tauri::{State, WebviewWindow};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AutoSaveRequest {
    pub(super) id: String,
    pub(super) text: String,
    pub(super) encoding: String,
    pub(super) version: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoSaveResult {
    pub(super) document: DocumentFile,
    pub(super) warning: Option<FileError>,
}

#[tauri::command(async)]
pub fn auto_save_document(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    snapshots: State<'_, FileSnapshots>,
    request: AutoSaveRequest,
) -> Result<AutoSaveResult, FileError> {
    check_window(&window)?;
    auto_save(&state, &snapshots, request)
}

pub(super) fn auto_save(
    state: &FileSessions,
    snapshots: &FileSnapshots,
    request: AutoSaveRequest,
) -> Result<AutoSaveResult, FileError> {
    let mut records = state.0.try_lock().map_err(|error| match error {
        TryLockError::WouldBlock => {
            FileError::new("saveBusy", "another file operation is in progress")
        }
        TryLockError::Poisoned(_) => FileError::new("state", "file state unavailable"),
    })?;
    let record = records
        .get_mut(&request.id)
        .ok_or_else(|| FileError::new("missingDocument", "an open disk document is required"))?;
    record.require_safe_path()?;
    if request.version != record.version {
        return Err(FileError::new("externalChange", "document version changed"));
    }
    if request.encoding != record.encoding {
        return Err(FileError::new(
            "documentChanged",
            "document encoding changed",
        ));
    }
    let mut warning = None;
    let written = storage::write_document_with_before_commit(
        &record.path,
        &request.text,
        &request.encoding,
        Some(&record.version),
        |bytes, bom| {
            // Match main's saveSnapshotIfPossible: automatic saving continues
            // if history fails, but the result explicitly reports that failure.
            let result = snapshots
                .0
                .lock()
                .map_err(|_| FileError::new("snapshot", "snapshot state unavailable"))
                .and_then(|store| {
                    store
                        .save(&record.path, bytes, &request.encoding, bom)
                        .map(|_| ())
                });
            if let Err(error) = result {
                warning = Some(FileError::new("snapshot", error.detail));
            }
            Ok(())
        },
    )?;
    record.version = written.version;
    record.bom = written.bom;
    record.saved_text = request.text.into();
    Ok(AutoSaveResult {
        document: DocumentFile::from_record(request.id, record, String::new()),
        warning,
    })
}
