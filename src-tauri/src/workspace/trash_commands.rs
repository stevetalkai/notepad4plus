use super::{
    commands::check_window,
    trash_models::{TrashPreparation, TrashResult},
    WorkspaceSessions,
};
use crate::files::{disk_state::DiskState, FileError, FileSessions};
use serde::Deserialize;
use tauri::{State, WebviewWindow};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrepareTrashRequest {
    workspace_id: String,
    node_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TrashRequest {
    workspace_id: String,
    node_id: String,
    operation_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CancelTrashRequest {
    workspace_id: String,
    node_id: String,
    operation_id: String,
    #[serde(default)]
    restore_document_ids: Vec<String>,
}

#[tauri::command(async)]
pub fn prepare_workspace_trash(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    files: State<'_, FileSessions>,
    request: PrepareTrashRequest,
) -> Result<TrashPreparation, FileError> {
    check_window(&window)?;
    state.prepare_trash(&files, &request.workspace_id, &request.node_id)
}

#[tauri::command(async)]
pub fn trash_workspace_node(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    files: State<'_, FileSessions>,
    disk: State<'_, DiskState>,
    request: TrashRequest,
) -> Result<TrashResult, FileError> {
    check_window(&window)?;
    state.trash_node(
        &files,
        &disk,
        &request.workspace_id,
        &request.node_id,
        &request.operation_id,
    )
}

#[tauri::command(async)]
pub fn cancel_workspace_trash(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    files: State<'_, FileSessions>,
    disk: State<'_, DiskState>,
    request: CancelTrashRequest,
) -> Result<(), FileError> {
    check_window(&window)?;
    state.cancel_trash(
        &files,
        &disk,
        &request.workspace_id,
        &request.node_id,
        &request.operation_id,
        &request.restore_document_ids,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn trash_contracts_accept_only_opaque_ids_and_captured_restore_ids() {
        let mut prepare = serde_json::json!({"workspaceId":"root", "nodeId":"node"});
        assert!(serde_json::from_value::<PrepareTrashRequest>(prepare.clone()).is_ok());
        prepare["path"] = serde_json::json!("outside");
        assert!(serde_json::from_value::<PrepareTrashRequest>(prepare).is_err());
        let request =
            serde_json::json!({"workspaceId":"root", "nodeId":"node", "operationId":"operation"});
        assert!(serde_json::from_value::<TrashRequest>(request.clone()).is_ok());
        assert!(
            serde_json::from_value::<CancelTrashRequest>(request.clone())
                .unwrap()
                .restore_document_ids
                .is_empty()
        );
        for key in [
            "path",
            "permanent",
            "overwrite",
            "text",
            "restoreDocumentIds",
        ] {
            let mut value = request.clone();
            value[key] = serde_json::json!([]);
            assert!(serde_json::from_value::<TrashRequest>(value).is_err());
        }
        let mut cancel = request;
        cancel["restoreDocumentIds"] = serde_json::json!(["captured"]);
        assert!(serde_json::from_value::<CancelTrashRequest>(cancel).is_ok());
    }
}
