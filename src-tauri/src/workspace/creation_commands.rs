use super::{commands::check_window, creation_service::CreationResult, WorkspaceSessions};
use crate::files::FileError;
use serde::Deserialize;
use tauri::{State, WebviewWindow};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateRequest {
    workspace_id: String,
    directory_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DuplicateRequest {
    workspace_id: String,
    node_id: String,
}

#[tauri::command(async)]
pub fn create_workspace_file(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: CreateRequest,
) -> Result<CreationResult, FileError> {
    check_window(&window)?;
    state.create_file(&request.workspace_id, &request.directory_id)
}

#[tauri::command(async)]
pub fn duplicate_workspace_file(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: DuplicateRequest,
) -> Result<CreationResult, FileError> {
    check_window(&window)?;
    state.duplicate_file(&request.workspace_id, &request.node_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creation_requests_only_accept_the_two_registered_ids() {
        let create = serde_json::json!({"workspaceId":"root", "directoryId":"dir"});
        assert!(serde_json::from_value::<CreateRequest>(create.clone()).is_ok());
        let duplicate = serde_json::json!({"workspaceId":"root", "nodeId":"file"});
        assert!(serde_json::from_value::<DuplicateRequest>(duplicate.clone()).is_ok());
        for field in ["path", "name", "directory_id", "text", "overwrite"] {
            let mut invalid = create.clone();
            invalid[field] = serde_json::json!("unselected");
            assert!(serde_json::from_value::<CreateRequest>(invalid).is_err());
            let mut invalid = duplicate.clone();
            invalid[field] = serde_json::json!("unselected");
            assert!(serde_json::from_value::<DuplicateRequest>(invalid).is_err());
        }
        assert!(serde_json::from_value::<CreateRequest>(duplicate).is_err());
        assert!(serde_json::from_value::<DuplicateRequest>(create).is_err());
    }
}
