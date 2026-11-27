use super::{
    commands::check_window,
    index_controller::IndexEmitter,
    index_models::{
        FindRequest, FindResult, IndexSnapshot, OpenIndexRequest, ReadIndexRequest, RevealRequest,
        RevealResult,
    },
    WorkspaceSessions,
};
use crate::files::{
    history_commands::remember_recent, recent::RecentFiles, DocumentFile, FileError, FileSessions,
};
use std::sync::Arc;
use tauri::{Emitter, State, WebviewWindow};

pub(super) fn emitter(window: &WebviewWindow) -> IndexEmitter {
    let window = window.clone();
    Arc::new(move |snapshot| {
        let _ = window.emit("workspace-index-changed", snapshot);
    })
}

#[tauri::command(async)]
pub fn read_workspace_index(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: ReadIndexRequest,
) -> Result<IndexSnapshot, FileError> {
    check_window(&window)?;
    state.read_index(&request.workspace_id, request.rebuild, emitter(&window))
}

#[tauri::command(async)]
pub fn find_workspace_files(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: FindRequest,
) -> Result<FindResult, FileError> {
    check_window(&window)?;
    state.find_files(request)
}

#[tauri::command(async)]
pub fn open_workspace_index_file(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    documents: State<'_, FileSessions>,
    recent: State<'_, RecentFiles>,
    request: OpenIndexRequest,
) -> Result<DocumentFile, FileError> {
    check_window(&window)?;
    let document = state.open_index_file(&documents, &request.workspace_id, &request.file_id)?;
    if let Some(path) = documents
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?
        .get(&document.id)
        .map(|record| record.path.clone())
    {
        remember_recent(&recent, &path);
    }
    Ok(document)
}

#[tauri::command(async)]
pub fn reveal_workspace_document(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    documents: State<'_, FileSessions>,
    request: RevealRequest,
) -> Result<RevealResult, FileError> {
    check_window(&window)?;
    state.reveal_document(&documents, request)
}
