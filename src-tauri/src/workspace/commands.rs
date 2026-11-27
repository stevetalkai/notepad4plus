use super::{
    session::{DirectoryResult, WorkspaceInfo},
    WorkspaceSessions,
};
use crate::files::{
    history_commands::remember_recent, recent::RecentFiles, DocumentFile, FileError, FileSessions,
};
use serde::Deserialize;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// Workspace commands are accepted only from the main window.
pub fn check_window(window: &WebviewWindow) -> Result<(), FileError> {
    check_label(window.label())
}

fn check_label(label: &str) -> Result<(), FileError> {
    if label != "main" {
        return Err(FileError::new("permission", "main window required"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_commands_require_the_main_window() {
        assert!(check_label("main").is_ok());
        for label in ["preview", "", "main-other"] {
            assert_eq!(check_label(label).unwrap_err().code, "permission");
        }
    }

    #[test]
    fn request_contract_only_accepts_ids_and_optional_locale_in_camel_case() {
        let request: ListRequest = serde_json::from_value(serde_json::json!({
            "workspaceId":"opaque-root", "directoryId":"opaque-directory", "visibleCount":200
        }))
        .unwrap();
        assert_eq!(request.workspace_id, "opaque-root");
        assert!(request.locale.is_none());
        let request: ListRequest = serde_json::from_value(serde_json::json!({
            "workspaceId":"opaque-root", "directoryId":"opaque-directory", "visibleCount":400, "locale":"sv-SE"
        })).unwrap();
        assert_eq!(request.locale.as_deref(), Some("sv-SE"));
        assert!(serde_json::from_value::<ListRequest>(serde_json::json!({
            "workspaceId":"root", "directoryId":"dir", "visibleCount":200, "path":"/unselected"
        }))
        .is_err());
        assert!(serde_json::from_value::<OpenRequest>(serde_json::json!({
            "workspaceId":"root", "nodeId":"file", "path":"/unselected"
        }))
        .is_err());
    }
}

#[tauri::command(async)]
pub fn pick_workspace(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
) -> Result<Option<WorkspaceInfo>, FileError> {
    check_window(&window)?;
    let revision = state.begin_pick()?;
    let Some(path) = app
        .dialog()
        .file()
        .set_parent(&window)
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let path = path
        .into_path()
        .map_err(|error| FileError::new("path", error.to_string()))?;
    let info = state.select(revision, &path)?;
    state.start_index(&info.id, super::index_commands::emitter(&window))?;
    Ok(Some(info))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListRequest {
    workspace_id: String,
    directory_id: String,
    visible_count: usize,
    locale: Option<String>,
}

#[tauri::command(async)]
pub fn list_workspace_directory(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: ListRequest,
) -> Result<DirectoryResult, FileError> {
    check_window(&window)?;
    state.list_directory(
        &request.workspace_id,
        &request.directory_id,
        request.visible_count,
        request.locale.as_deref(),
    )
}

#[tauri::command(async)]
pub fn close_workspace(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    workspace_id: Option<String>,
) -> Result<(), FileError> {
    check_window(&window)?;
    if let Some(id) = workspace_id {
        state.close(&id)
    } else {
        state.close_optional(None)
    }
}

#[tauri::command(async)]
pub fn release_workspace(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    workspace_id: String,
) -> Result<(), FileError> {
    check_window(&window)?;
    state.release(&workspace_id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenRequest {
    workspace_id: String,
    node_id: String,
}

#[tauri::command(async)]
pub fn open_workspace_file(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    documents: State<'_, FileSessions>,
    recent: State<'_, RecentFiles>,
    request: OpenRequest,
) -> Result<DocumentFile, FileError> {
    check_window(&window)?;
    let document = state.open_file(&documents, &request.workspace_id, &request.node_id)?;
    let path = documents
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?
        .get(&document.id)
        .map(|record| record.path.clone());
    if let Some(path) = path {
        remember_recent(&recent, &path);
    }
    Ok(document)
}
