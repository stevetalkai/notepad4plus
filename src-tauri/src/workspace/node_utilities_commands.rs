use super::{
    commands::check_window,
    node_utilities_models::{NodeTextKind, NodeTextResult, ShowNodeResult},
    WorkspaceSessions,
};
use crate::files::FileError;
use serde::Deserialize;
use tauri::{State, WebviewWindow};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NodeTextRequest {
    workspace_id: String,
    node_id: String,
    kind: NodeTextKind,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShowNodeRequest {
    workspace_id: String,
    node_id: String,
}

#[tauri::command(async)]
pub fn read_workspace_node_text(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: NodeTextRequest,
) -> Result<NodeTextResult, FileError> {
    check_window(&window)?;
    state.read_node_text(&request.workspace_id, &request.node_id, request.kind)
}

#[tauri::command(async)]
pub fn show_workspace_node(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: ShowNodeRequest,
) -> Result<ShowNodeResult, FileError> {
    check_window(&window)?;
    state.show_node(&request.workspace_id, &request.node_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_text_contract_requires_ids_and_a_known_kind_without_arbitrary_paths() {
        for kind in ["path", "name"] {
            let request = serde_json::json!({"workspaceId":"root", "nodeId":"node", "kind":kind});
            assert!(serde_json::from_value::<NodeTextRequest>(request.clone()).is_ok());
            for key in ["path", "name", "uri", "text", "shell"] {
                let mut altered = request.clone();
                altered[key] = serde_json::json!("outside");
                assert!(serde_json::from_value::<NodeTextRequest>(altered).is_err());
            }
        }
        for kind in ["uri", "Path", "NAME", "", "../outside"] {
            assert!(
                serde_json::from_value::<NodeTextRequest>(serde_json::json!({
                    "workspaceId":"root", "nodeId":"node", "kind":kind
                }))
                .is_err()
            );
        }
        assert!(
            serde_json::from_value::<NodeTextRequest>(serde_json::json!({
                "workspaceId":"root", "nodeId":"node"
            }))
            .is_err()
        );
    }

    #[test]
    fn show_node_contract_accepts_only_opaque_ids_and_serializes_actual_modes() {
        let request = serde_json::json!({"workspaceId":"root", "nodeId":"node"});
        assert!(serde_json::from_value::<ShowNodeRequest>(request.clone()).is_ok());
        for key in ["path", "uri", "program", "args", "command", "kind"] {
            let mut altered = request.clone();
            altered[key] = serde_json::json!("outside");
            assert!(serde_json::from_value::<ShowNodeRequest>(altered).is_err());
        }
        use super::super::node_utilities_models::ShowNodeMode;
        assert_eq!(
            serde_json::to_value(ShowNodeMode::SelectionRequested).unwrap(),
            "selectionRequested"
        );
        assert_eq!(
            serde_json::to_value(ShowNodeMode::ParentOpened).unwrap(),
            "parentOpened"
        );
    }
}
