use super::{
    commands::check_window,
    search_controller::SearchEmitter,
    search_models::{
        SearchInfo, SearchOpenRequest, SearchRequest, SearchSessionRequest, SearchUpdate,
    },
    WorkspaceSessions,
};
use crate::files::{
    history_commands::remember_recent, recent::RecentFiles, DocumentFile, FileError, FileSessions,
};
use serde::Serialize;
use std::sync::Arc;
use tauri::{Emitter, State, WebviewWindow};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchProgress<'a> {
    workspace_id: &'a str,
    search_id: &'a str,
    update: &'a SearchUpdate,
}

#[derive(Default)]
pub struct SearchFolder(pub WorkspaceSessions);

fn search_root<'a>(
    workspace: &'a WorkspaceSessions,
    folder: &'a SearchFolder,
    id: &str,
) -> Result<&'a WorkspaceSessions, FileError> {
    let current = folder.0.lock()?.info().is_some_and(|info| info.id == id);
    Ok(if current { &folder.0 } else { workspace })
}

#[tauri::command(async)]
pub fn pick_search_folder(
    app: tauri::AppHandle,
    window: WebviewWindow,
    folder: State<'_, SearchFolder>,
) -> Result<Option<super::session::WorkspaceInfo>, FileError> {
    use tauri_plugin_dialog::DialogExt;
    check_window(&window)?;
    let revision = folder.0.begin_pick()?;
    let Some(selected) = app
        .dialog()
        .file()
        .set_parent(&window)
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let path = selected
        .into_path()
        .map_err(|e| FileError::new("path", e.to_string()))?;
    folder.0.select(revision, &path).map(Some)
}

#[tauri::command(async)]
pub fn start_workspace_search(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    folder: State<'_, SearchFolder>,
    request: SearchRequest,
) -> Result<SearchInfo, FileError> {
    check_window(&window)?;
    search_root(&state, &folder, &request.workspace_id)?.start_search(request)
}

#[tauri::command(async)]
pub fn read_workspace_search_page(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    folder: State<'_, SearchFolder>,
    request: SearchSessionRequest,
) -> Result<SearchUpdate, FileError> {
    check_window(&window)?;
    let emitter: SearchEmitter = Arc::new(move |update| {
        let _ = window.emit(
            "workspace-search-progress",
            SearchProgress {
                workspace_id: &update.workspace_id,
                search_id: &update.search_id,
                update: &update,
            },
        );
    });
    search_root(&state, &folder, &request.workspace_id)?.search_page(request, emitter)
}
#[tauri::command(async)]
pub fn cancel_workspace_search(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    folder: State<'_, SearchFolder>,
    request: SearchSessionRequest,
) -> Result<bool, FileError> {
    check_window(&window)?;
    search_root(&state, &folder, &request.workspace_id)?.cancel_search(request)
}
#[tauri::command(async)]
pub fn open_workspace_search_result(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    folder: State<'_, SearchFolder>,
    documents: State<'_, FileSessions>,
    recent: State<'_, RecentFiles>,
    request: SearchOpenRequest,
) -> Result<DocumentFile, FileError> {
    check_window(&window)?;
    let document = search_root(&state, &folder, &request.workspace_id)?
        .open_search_result(&documents, request)?;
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
