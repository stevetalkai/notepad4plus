use super::{
    commands::check_window, replace_backup_store::ReplaceBackupStore,
    replace_execution_models::ReplaceExecutionResult, replace_models::ReplacePreviewSession,
    WorkspaceSessions,
};
use crate::files::{disk_state::DiskState, FileError, FileSessions};
use tauri::{AppHandle, Manager, State, WebviewWindow};

// Execution keeps a frozen native preview; the UI pauses saving and reloads
// only the existing document IDs reported by checked physical writes.
#[tauri::command(async)]
pub fn execute_workspace_replace(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    files: State<'_, FileSessions>,
    disk: State<'_, DiskState>,
    request: ReplacePreviewSession,
) -> Result<ReplaceExecutionResult, FileError> {
    check_window(&window)?;
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| FileError::new("path", error.to_string()))?;
    let backup = ReplaceBackupStore::new(directory.join("BatchBackups"));
    state.execute_replace(request, &backup, &files, &disk, |_| {})
}
