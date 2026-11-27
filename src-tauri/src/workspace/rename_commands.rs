use super::{commands::check_window, rename_service::RenameResult, WorkspaceSessions};
use crate::files::{disk_state::DiskState, FileError, FileSessions};
use serde::Deserialize;
use tauri::{State, WebviewWindow};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RenameRequest {
    workspace_id: String,
    node_id: String,
    new_name: String,
}

#[tauri::command(async)]
pub fn rename_workspace_node(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    files: State<'_, FileSessions>,
    disk: State<'_, DiskState>,
    request: RenameRequest,
) -> Result<RenameResult, FileError> {
    check_window(&window)?;
    state.rename_node(
        &files,
        &disk,
        &request.workspace_id,
        &request.node_id,
        &request.new_name,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rename_accepts_only_registered_ids_and_one_new_filename() {
        let valid = serde_json::json!({"workspaceId":"root", "nodeId":"node", "newName":"name"});
        assert!(serde_json::from_value::<RenameRequest>(valid.clone()).is_ok());
        for field in [
            "path",
            "oldPath",
            "overwrite",
            "directoryId",
            "text",
            "version",
        ] {
            let mut input = valid.clone();
            input[field] = serde_json::json!("external");
            assert!(serde_json::from_value::<RenameRequest>(input).is_err());
        }
        for field in ["workspaceId", "nodeId", "newName"] {
            let mut input = valid.clone();
            input.as_object_mut().unwrap().remove(field);
            assert!(serde_json::from_value::<RenameRequest>(input).is_err());
        }
    }
}
