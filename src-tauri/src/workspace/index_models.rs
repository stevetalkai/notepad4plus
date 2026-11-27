use super::session::DirectoryResult;
use crate::files::FileError;
use serde::{Deserialize, Serialize};

pub(super) const INDEX_LIMIT: usize = 50_000;
pub const QUERY_PAGE_SIZE: usize = 200;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexSnapshot {
    pub workspace_id: String,
    pub revision: u64,
    pub is_scanning: bool,
    pub indexed_count: usize,
    pub limit: usize,
    pub is_truncated: bool,
    pub extensions: Vec<String>,
    pub tree_changed: bool,
    pub warnings: Vec<FileError>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexEntry {
    pub id: String,
    pub name: String,
    pub path: String,
    pub relative_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FindResult {
    pub workspace_id: String,
    pub revision: u64,
    pub entries: Vec<IndexEntry>,
    pub total: usize,
    pub offset: usize,
    pub has_more: bool,
    pub is_truncated: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevealResult {
    pub workspace_id: String,
    pub node_id: String,
    pub ancestor_directory_ids: Vec<String>,
    pub directories: Vec<DirectoryResult>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReadIndexRequest {
    pub workspace_id: String,
    #[serde(default)]
    pub rebuild: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FindRequest {
    pub workspace_id: String,
    pub query: String,
    #[serde(default)]
    pub offset: usize,
    pub revision: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenIndexRequest {
    pub workspace_id: String,
    pub file_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RequestedCount {
    pub directory_id: String,
    pub visible_count: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RevealRequest {
    pub workspace_id: String,
    pub document_id: String,
    pub locale: Option<String>,
    #[serde(default)]
    pub requested_counts: Vec<RequestedCount>,
}
