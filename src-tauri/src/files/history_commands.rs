use super::{
    commands::check_window,
    opened,
    recent::{RecentFiles, RecentResult},
    storage, DocumentFile, FileError, FileSessions,
};
use std::path::Path;
use tauri::{State, WebviewWindow};

pub(crate) fn remember_recent(recent: &RecentFiles, path: &Path) {
    if let Ok(mut store) = recent.0.lock() {
        store.add(path);
    }
}

#[tauri::command(async)]
pub fn list_recent_documents(
    window: WebviewWindow,
    recent: State<'_, RecentFiles>,
) -> Result<RecentResult, FileError> {
    check_window(&window)?;
    Ok(recent
        .0
        .lock()
        .map_err(|_| FileError::new("state", "recent files unavailable"))?
        .list())
}

#[tauri::command(async)]
pub fn clear_recent_documents(
    window: WebviewWindow,
    recent: State<'_, RecentFiles>,
) -> Result<RecentResult, FileError> {
    check_window(&window)?;
    let mut store = recent
        .0
        .lock()
        .map_err(|_| FileError::new("state", "recent files unavailable"))?;
    store.clear();
    Ok(store.list())
}

pub(super) fn open_known_path(
    state: &FileSessions,
    path: &Path,
) -> Result<DocumentFile, FileError> {
    let (record, text) = storage::read_document(path, None)?;
    opened::register(state, record, text)
}

#[tauri::command(async)]
pub fn open_recent_document(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    recent: State<'_, RecentFiles>,
    recent_id: String,
) -> Result<DocumentFile, FileError> {
    check_window(&window)?;
    let path = recent
        .0
        .lock()
        .map_err(|_| FileError::new("state", "recent files unavailable"))?
        .get(&recent_id)
        .ok_or_else(|| FileError::new("missingDocument", &recent_id))?;
    let document = open_known_path(&state, &path)?;
    remember_recent(&recent, &path);
    Ok(document)
}

#[tauri::command(async)]
pub fn reopen_document(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    recent: State<'_, RecentFiles>,
    id: String,
) -> Result<DocumentFile, FileError> {
    check_window(&window)?;
    let previous = state
        .1
        .lock()
        .map_err(|_| FileError::new("state", "closed files unavailable"))?
        .iter()
        .find(|(closed_id, _)| closed_id == &id)
        .map(|(_, path)| path.clone())
        .ok_or_else(|| FileError::new("missingDocument", &id))?;
    let document = open_known_path(&state, &previous)?;
    state
        .1
        .lock()
        .map_err(|_| FileError::new("state", "closed files unavailable"))?
        .retain(|(closed_id, _)| closed_id != &id);
    remember_recent(&recent, &previous);
    Ok(document)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn known_paths_reopen_current_disk_text_and_duplicate_open_keeps_version() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("file.txt");
        std::fs::write(&path, "old").unwrap();
        let state = FileSessions::default();
        let first = open_known_path(&state, &path).unwrap();
        std::fs::write(&path, "new 中文").unwrap();
        let duplicate = open_known_path(&state, &path).unwrap();
        assert_eq!(duplicate.id, first.id);
        assert_eq!(duplicate.version, first.version);
        state.0.lock().unwrap().remove(&first.id);
        let reopened = open_known_path(&state, &path).unwrap();
        assert_eq!(reopened.text, "new 中文");
        assert_ne!(reopened.version, first.version);
    }
}
