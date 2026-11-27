use crate::files::FileError;
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceExecutionFile {
    pub id: String,
    pub relative_path: String,
    pub match_count: usize,
    pub document_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceExecutionFailure {
    pub id: String,
    pub relative_path: String,
    pub uncertain: bool,
    pub error: FileError,
}

// Raw paths, identities and hashes remain native. Display names confer no write authority.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceExecutionResult {
    pub workspace_id: String,
    pub preview_id: String,
    pub run_id: Option<String>,
    pub planned_files: usize,
    pub total_matches: usize,
    pub written_matches: usize,
    pub written_files: Vec<ReplaceExecutionFile>,
    pub failed_files: Vec<ReplaceExecutionFailure>,
    pub cancelled: bool,
    pub error: Option<FileError>,
    pub history_saved: bool,
    pub refresh_directory_ids: Vec<String>,
}
