use super::tree::WorkspaceEntry;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NodeTextKind {
    Path,
    Name,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeTextResult {
    pub workspace_id: String,
    pub node_id: String,
    pub entry: WorkspaceEntry,
    pub text: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ShowNodeMode {
    SelectionRequested,
    #[cfg_attr(not(any(target_os = "linux", test)), allow(dead_code))]
    ParentOpened,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowNodeResult {
    pub workspace_id: String,
    pub node_id: String,
    pub entry: WorkspaceEntry,
    pub mode: ShowNodeMode,
}
