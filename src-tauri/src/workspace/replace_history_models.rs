// Product history deliberately exposes display information and opaque IDs only.
// Persisted native names, node chains, digests and the backup location stay native.
use crate::files::FileError;
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceHistoryList {
    pub workspace_id: String,
    pub runs: Vec<ReplaceHistoryRun>,
    pub warnings: Vec<FileError>,
    pub pruned_runs: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceHistoryPrune {
    pub workspace_id: String,
    pub pruned_runs: usize,
    pub warnings: Vec<FileError>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryError {
    pub code: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceHistoryRun {
    pub id: String,
    pub operation_kind: String,
    pub batch: Option<super::replace_backup_models::BatchBackupMetadata>,
    pub batch_report_available: bool,
    pub query: String,
    pub created_at_millis: u64,
    pub finished_at_millis: Option<u64>,
    pub expires_at_millis: Option<u64>,
    pub planned_file_count: usize,
    pub total_matches: usize,
    pub modified_count: usize,
    pub cancelled: bool,
    pub finished: bool,
    pub active: bool,
    pub restorable_files: usize,
    pub error: Option<HistoryError>,
    pub files: Vec<ReplaceHistoryFile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceHistoryFile {
    pub id: String,
    pub relative_path: String,
    pub state: String,
    pub match_count: usize,
    pub restored_at_millis: Option<u64>,
    pub error: Option<HistoryError>,
}
