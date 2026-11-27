use crate::files::FileError;
use serde::{Deserialize, Serialize};

pub(super) const PAGE_SIZE: usize = 500;
pub(super) const MAX_SKIPPED_DETAILS: usize = 200;

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SearchMode {
    #[default]
    Standard,
    MultiKeywordLine,
    MultiKeywordParagraph,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchRequest {
    pub workspace_id: String,
    pub directory_id: String,
    pub query: String,
    pub match_case: bool,
    pub whole_word: bool,
    pub is_regex: bool,
    pub mode: SearchMode,
    pub selected_extensions: Vec<String>,
    pub glob_pattern: String,
    pub file_name_keywords: String,
    pub include_hidden_files: bool,
    pub excluded_directory_names: Vec<String>,
    pub locale: Option<String>,
}

#[cfg(test)]
impl SearchRequest {
    pub(super) fn fixture(query: &str) -> Self {
        Self {
            workspace_id: "workspace".into(),
            directory_id: "directory".into(),
            query: query.into(),
            match_case: false,
            whole_word: false,
            is_regex: false,
            mode: SearchMode::Standard,
            selected_extensions: vec![],
            glob_pattern: String::new(),
            file_name_keywords: String::new(),
            include_hidden_files: false,
            excluded_directory_names: super::search_scan::ScanOptions::default()
                .excluded_directories
                .into_iter()
                .collect(),
            locale: Some("en-US".into()),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchSessionRequest {
    pub workspace_id: String,
    pub search_id: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchOpenRequest {
    pub workspace_id: String,
    pub search_id: String,
    pub match_id: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchScopeInfo {
    pub directory_id: String,
    pub name: String,
    pub path: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchInfo {
    pub search_id: String,
    pub workspace_id: String,
    pub scope: SearchScopeInfo,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchLineMatch {
    pub id: String,
    pub line_number: usize,
    pub line_text: String,
    pub match_count: usize,
    pub start_column: usize,
    pub end_column: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFileGroup {
    pub id: String,
    pub file_name: String,
    pub path: String,
    pub relative_path: String,
    pub matches: Vec<SearchLineMatch>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSkippedFile {
    pub id: String,
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub limit_bytes: u64,
    pub error: Option<FileError>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub query: String,
    pub mode: SearchMode,
    pub match_case: bool,
    pub total_matches: usize,
    pub file_count: usize,
    pub skipped_file_count: usize,
    pub skipped_files: Vec<SearchSkippedFile>,
    pub is_truncated: bool,
    pub elapsed_seconds: f64,
    pub error: Option<FileError>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchUpdate {
    pub search_id: String,
    pub workspace_id: String,
    pub scanned_files: usize,
    pub finished: bool,
    pub result: SearchResult,
    pub file_groups: Vec<SearchFileGroup>,
}
