use super::{
    commands::check_window, record_service::RestoreResult, records::RecordsResult,
    session::WorkspaceInfo, WorkspaceSessions,
};
use crate::files::FileError;
use tauri::{State, WebviewWindow};

#[tauri::command(async)]
pub fn list_workspace_records(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
) -> Result<RecordsResult, FileError> {
    check_window(&window)?;
    state.list_records()
}

#[tauri::command(async)]
pub fn open_saved_workspace(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    record_id: String,
) -> Result<WorkspaceInfo, FileError> {
    check_window(&window)?;
    let info = state.open_saved(&record_id)?;
    state.start_index(&info.id, super::index_commands::emitter(&window))?;
    Ok(info)
}

#[tauri::command(async)]
pub fn restore_workspace(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
) -> Result<RestoreResult, FileError> {
    check_window(&window)?;
    // A renderer reload retains the native workspace and its authorized nodes.
    // Return that session instead of opening the saved folder a second time.
    if let Some(root) = state.current_info()? {
        return Ok(RestoreResult {
            root: Some(root),
            warning: state.list_records()?.warning,
        });
    }
    let result = state.restore()?;
    if let Some(info) = &result.root {
        state.start_index(&info.id, super::index_commands::emitter(&window))?;
    }
    Ok(result)
}

#[tauri::command(async)]
pub fn cancel_workspace_restore(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
) -> Result<(), FileError> {
    check_window(&window)?;
    state.cancel_restore()
}

#[tauri::command(async)]
pub fn toggle_workspace_favorite(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    workspace_id: String,
) -> Result<RecordsResult, FileError> {
    check_window(&window)?;
    state.toggle_favorite(&workspace_id)
}

#[tauri::command(async)]
pub fn clear_recent_workspaces(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
) -> Result<RecordsResult, FileError> {
    check_window(&window)?;
    state.clear_recent()
}
