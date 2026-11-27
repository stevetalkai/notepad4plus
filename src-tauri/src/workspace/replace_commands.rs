use super::{
    commands::check_window,
    replace_models::{
        ReplacePreviewInfo, ReplacePreviewRequest, ReplacePreviewSession, ReplacePreviewUpdate,
        ReplacePreviewValidation,
    },
    WorkspaceSessions,
};
use crate::files::FileError;
use tauri::{State, WebviewWindow};

#[tauri::command(async)]
pub fn start_workspace_replace_preview(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: ReplacePreviewRequest,
) -> Result<ReplacePreviewInfo, FileError> {
    check_window(&window)?;
    state.start_replace_preview(request)
}

#[tauri::command(async)]
pub fn read_workspace_replace_preview(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: ReplacePreviewSession,
) -> Result<ReplacePreviewUpdate, FileError> {
    check_window(&window)?;
    state.replace_preview_page(request)
}

#[tauri::command(async)]
pub fn cancel_workspace_replace_preview(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: ReplacePreviewSession,
) -> Result<bool, FileError> {
    check_window(&window)?;
    state.cancel_replace_preview(request)
}

#[tauri::command(async)]
pub fn validate_workspace_replace_preview(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: ReplacePreviewSession,
) -> Result<ReplacePreviewValidation, FileError> {
    check_window(&window)?;
    state.validate_replace_preview(request)
}
