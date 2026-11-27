use super::{
    commands::check_window,
    replace_backup_store::ReplaceBackupStore,
    replace_history_models::{ReplaceHistoryList, ReplaceHistoryPrune},
    replace_history_preview::{read_history_file, ReplaceHistoryPreview},
    WorkspaceSessions,
};
use crate::files::FileError;
use serde::Deserialize;
use std::{
    sync::atomic::AtomicBool,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, State, WebviewWindow};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HistoryWorkspaceRequest {
    pub workspace_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HistoryFileRequest {
    pub workspace_id: String,
    pub run_id: String,
    pub file_id: String,
}

/// The history's backup store in the app data directory.
pub fn backup_store(app: &AppHandle) -> Result<ReplaceBackupStore, FileError> {
    Ok(ReplaceBackupStore::new(
        app.path()
            .app_data_dir()
            .map_err(|error| FileError::new("path", error.to_string()))?
            .join("BatchBackups"),
    ))
}

fn now_millis() -> Result<u64, FileError> {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| FileError::new("state", error.to_string()))?
        .as_millis();
    u64::try_from(millis).map_err(|_| FileError::new("state", "time unavailable"))
}

#[tauri::command(async)]
pub fn list_workspace_replace_history(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: HistoryWorkspaceRequest,
) -> Result<ReplaceHistoryList, FileError> {
    check_window(&window)?;
    let scope = state.replace_history_scope(&request.workspace_id)?;
    let result =
        backup_store(&app)?.list_history(&scope, &AtomicBool::new(false), now_millis()?)?;
    state.replace_history_scope(&request.workspace_id)?;
    Ok(result)
}

#[tauri::command(async)]
pub fn read_workspace_replace_history_file(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: HistoryFileRequest,
) -> Result<ReplaceHistoryPreview, FileError> {
    check_window(&window)?;
    let scope = state.replace_history_scope(&request.workspace_id)?;
    let cancel = AtomicBool::new(false);
    let run = backup_store(&app)?.load_run(&scope, &request.run_id, &cancel)?;
    let result = read_history_file(&scope, &run, &request.file_id, &cancel)?;
    state.replace_history_scope(&request.workspace_id)?;
    Ok(result)
}

#[tauri::command(async)]
pub fn clear_workspace_replace_history(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: HistoryWorkspaceRequest,
) -> Result<ReplaceHistoryPrune, FileError> {
    check_window(&window)?;
    let scope = state.replace_history_scope(&request.workspace_id)?;
    let result = backup_store(&app)?.clear_history(&scope, &AtomicBool::new(false))?;
    state.replace_history_scope(&request.workspace_id)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::paths;

    #[test]
    fn history_workspace_identity_must_be_current() {
        let state = WorkspaceSessions::default();
        assert_eq!(
            state.replace_history_scope("foreign").err().unwrap().code,
            paths::changed().code
        );
    }
}
