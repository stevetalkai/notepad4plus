// Batch script runs in the shared backup history: the parts of their record
// that the history list, previews and validation read. The batch feature that
// writes these records lives in the app that wraps this library.
use super::{
    replace_backup_models::ReplaceBackupRecord,
    replace_backup_store::{corrupt, valid_digest},
    replace_native_path::StoredNode,
};
use crate::{
    files::FileError,
    scripts::protocol::{ScriptDiagnostic, ScriptError, ScriptSummary},
};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// The report of a batch run, stored next to its backups.
pub const REPORT_NAME: &str = "report.jsonl";

/// Result rows per page, for live runs and saved reports alike.
pub const RESULT_PAGE_SIZE: usize = 200;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum BatchFileStatus {
    DryRunPreview,
    Transformed,
    Reverted,
    Analyzed,
    NoChange,
    Error,
    Skipped,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BatchError {
    pub code: String,
    pub detail: String,
}

impl BatchError {
    pub fn new(code: &str, detail: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            detail: detail.into(),
        }
    }
}
impl From<FileError> for BatchError {
    fn from(error: FileError) -> Self {
        Self::new(error.code, error.detail)
    }
}
impl From<ScriptError> for BatchError {
    fn from(error: ScriptError) -> Self {
        Self::new(&error.code, error.message)
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchSummary {
    pub total_files: usize,
    pub transformed_count: usize,
    pub analyzed_count: usize,
    pub no_change_count: usize,
    pub error_count: usize,
    pub skipped_count: usize,
    pub elapsed_seconds: f64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BatchHistoryErrorDetail {
    pub relative_path: String,
    pub error: BatchError,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BatchReportReference {
    pub node: StoredNode,
    pub sha256: String,
    pub size_bytes: u64,
    pub count: usize,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BatchHistoryResult {
    pub id: String,
    pub relative_path: String,
    pub file_name: String,
    pub status: BatchFileStatus,
    pub summary: Option<ScriptSummary>,
    pub diagnostics: Vec<ScriptDiagnostic>,
    pub error: Option<BatchError>,
    pub backup_file_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BatchHistoryRequest {
    pub workspace_id: String,
    pub run_id: String,
    pub offset: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchHistoryPage {
    pub workspace_id: String,
    pub run_id: String,
    pub offset: usize,
    pub total_files: usize,
    pub has_more: bool,
    pub files: Vec<BatchHistoryResult>,
}

pub(super) fn validate_reference(record: &ReplaceBackupRecord) -> Result<(), FileError> {
    if let Some(reference) = &record.batch_report {
        let node = reference.node.to_node()?;
        if record.operation_kind != "batchScript"
            || node.is_directory
            || node.relative != Path::new(&record.id).join(REPORT_NAME)
            || !valid_digest(&reference.sha256)
            || reference.size_bytes == u64::MAX
            || reference.count > record.planned_file_count
            || record
                .batch
                .as_ref()
                .is_none_or(|b| b.processed() != reference.count)
        {
            return Err(corrupt("invalid report reference"));
        }
    }
    Ok(())
}
