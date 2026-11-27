use super::search_models::{SearchRequest, SearchScopeInfo, SearchSkippedFile};
use crate::files::FileError;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplacePreviewRequest {
    pub search: SearchRequest,
    pub replacement: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplacePreviewSession {
    pub workspace_id: String,
    pub preview_id: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplacePreviewInfo {
    pub workspace_id: String,
    pub preview_id: String,
    pub scope: SearchScopeInfo,
    pub query: String,
    pub replacement: String,
    pub match_case: bool,
    pub whole_word: bool,
    pub is_regex: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplacePreviewFile {
    pub id: String,
    pub file_name: String,
    pub path: String,
    pub relative_path: String,
    pub match_count: usize,
    pub changed: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplacePreviewUpdate {
    pub workspace_id: String,
    pub preview_id: String,
    pub scanned_files: usize,
    pub finished: bool,
    pub cancelled: bool,
    pub total_matches: usize,
    pub file_count: usize,
    pub files: Vec<ReplacePreviewFile>,
    pub skipped_file_count: usize,
    pub skipped_files: Vec<SearchSkippedFile>,
    pub error: Option<FileError>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplacePreviewValidation {
    pub workspace_id: String,
    pub preview_id: String,
    pub total_matches: usize,
    pub file_count: usize,
    pub verified_files: usize,
}
