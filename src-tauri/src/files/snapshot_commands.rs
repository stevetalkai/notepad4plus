use super::{
    commands::check_window,
    snapshot_preferences::SnapshotPreferences,
    snapshots::{FileSnapshots, SnapshotContent, SnapshotInfo},
    FileError, FileRecord, FileSessions,
};
use tauri::{State, WebviewWindow};

pub(super) fn known_record(state: &FileSessions, id: &str) -> Result<FileRecord, FileError> {
    state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?
        .get(id)
        .cloned()
        .ok_or_else(|| FileError::new("document", "opened file required"))
}

#[tauri::command(async)]
pub fn list_file_snapshots(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    snapshots: State<'_, FileSnapshots>,
    id: String,
) -> Result<Vec<SnapshotInfo>, FileError> {
    check_window(&window)?;
    let record = known_record(&state, &id)?;
    snapshots
        .0
        .lock()
        .map_err(|_| FileError::new("state", "snapshot state unavailable"))?
        .list(&record.path)
}

#[tauri::command(async)]
pub fn read_file_snapshot(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    snapshots: State<'_, FileSnapshots>,
    id: String,
    snapshot_id: String,
) -> Result<SnapshotContent, FileError> {
    check_window(&window)?;
    let record = known_record(&state, &id)?;
    snapshots
        .0
        .lock()
        .map_err(|_| FileError::new("state", "snapshot state unavailable"))?
        .read(&record.path, &snapshot_id)
}

#[tauri::command(async)]
pub fn delete_file_snapshot(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    snapshots: State<'_, FileSnapshots>,
    id: String,
    snapshot_id: String,
) -> Result<(), FileError> {
    check_window(&window)?;
    let record = known_record(&state, &id)?;
    snapshots
        .0
        .lock()
        .map_err(|_| FileError::new("state", "snapshot state unavailable"))?
        .delete(&record.path, &snapshot_id)
}

#[tauri::command(async)]
pub fn get_snapshot_preferences(
    window: WebviewWindow,
    snapshots: State<'_, FileSnapshots>,
) -> Result<SnapshotPreferences, FileError> {
    check_window(&window)?;
    Ok(snapshots
        .0
        .lock()
        .map_err(|_| FileError::new("state", "snapshot state unavailable"))?
        .preferences())
}

#[tauri::command(async)]
pub fn set_snapshot_retention(
    window: WebviewWindow,
    snapshots: State<'_, FileSnapshots>,
    retention: usize,
) -> Result<SnapshotPreferences, FileError> {
    check_window(&window)?;
    snapshots
        .0
        .lock()
        .map_err(|_| FileError::new("state", "snapshot state unavailable"))?
        .set_retention(retention)
}
