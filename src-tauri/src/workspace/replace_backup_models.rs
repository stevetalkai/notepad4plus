// Source: fixed main de52d696 BatchBackupStore / BatchRunHistoryStore. Native
// backup identities and write intents additionally retain partial/crash evidence.
use super::{
    batch_record::BatchSummary,
    paths::Identity,
    replace_history_cleanup_state::CleanupIntent,
    replace_native_path::{NativePath, StoredNode},
};
use crate::files::FileError;
use serde::{Deserialize, Serialize};

pub const BACKUP_SCHEMA_VERSION: u8 = 3;
pub const RETENTION_MILLIS: u64 = 7 * 24 * 60 * 60 * 1000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum BackupFileState {
    BackedUp,
    Writing,
    Written,
    Failed,
    Uncertain,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RestoreFileState {
    #[default]
    None,
    Writing,
    Restored,
    Failed,
    Uncertain,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupError {
    pub code: String,
    pub detail: String,
}

impl From<&FileError> for BackupError {
    fn from(error: &FileError) -> Self {
        Self {
            code: error.code.to_owned(),
            detail: error.detail.clone(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplaceBackupFile {
    pub id: String,
    pub relative_path: NativePath,
    pub original_node: StoredNode,
    pub backup_node: Option<StoredNode>,
    pub raw_sha256: String,
    pub backup_sha256: String,
    pub size_bytes: u64,
    pub match_count: usize,
    pub changed: bool,
    pub state: BackupFileState,
    pub intended_node: Option<StoredNode>,
    pub written_node: Option<StoredNode>,
    pub new_sha256: Option<String>,
    pub error: Option<BackupError>,
    #[serde(default)]
    pub restore_state: RestoreFileState,
    #[serde(default)]
    pub restored_at_millis: Option<u64>,
    #[serde(default)]
    pub restore_intended_node: Option<StoredNode>,
    #[serde(default)]
    pub restore_sha256: Option<String>,
    #[serde(default)]
    pub restored_node: Option<StoredNode>,
    #[serde(default)]
    pub restore_error: Option<BackupError>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplaceBackupRecord {
    pub schema_version: u8,
    pub operation_kind: String,
    pub id: String,
    pub preview_id: String,
    pub root_native_path: NativePath,
    pub root_identity: Identity,
    pub scope_node: StoredNode,
    pub query: String,
    pub replacement_sha256: String,
    pub replacement_size_bytes: u64,
    pub replacement_node: Option<StoredNode>,
    pub match_case: bool,
    pub whole_word: bool,
    pub is_regex: bool,
    pub created_at_millis: u64,
    pub finished_at_millis: Option<u64>,
    pub expires_at_millis: u64,
    pub planned_file_count: usize,
    pub total_matches: usize,
    pub modified_count: usize,
    pub prepared: bool,
    pub finished: bool,
    pub cancelled: bool,
    pub error: Option<BackupError>,
    pub files: Vec<ReplaceBackupFile>,
    #[serde(default)]
    pub storage_identity: Option<Identity>,
    #[serde(default)]
    pub run_node: Option<StoredNode>,
    #[serde(default)]
    pub files_node: Option<StoredNode>,
    #[serde(default)]
    pub cleanup_intent: Option<CleanupIntent>,
    // Schema 3 replacement records predate batch script application.
    #[serde(default)]
    pub batch: Option<BatchBackupMetadata>,
    #[serde(default)]
    pub batch_report: Option<super::batch_record::BatchReportReference>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BatchBackupMetadata {
    pub script_id: String,
    pub script_name: String,
    pub summary: BatchSummary,
    #[serde(default)]
    pub is_preview: bool,
    #[serde(default)]
    pub processed_files: usize,
    #[serde(default = "execution_mode")]
    pub mode: String,
    #[serde(default)]
    pub lines_added: usize,
    #[serde(default)]
    pub lines_deleted: usize,
    #[serde(default)]
    pub error_details: Vec<super::batch_record::BatchHistoryErrorDetail>,
}
fn execution_mode() -> String {
    "execution".into()
}
impl BatchBackupMetadata {
    pub fn new(script_id: String, script_name: String, summary: BatchSummary, mode: &str) -> Self {
        Self {
            script_id,
            script_name,
            summary,
            is_preview: mode == "preview",
            processed_files: 0,
            mode: mode.into(),
            lines_added: 0,
            lines_deleted: 0,
            error_details: vec![],
        }
    }
    pub(super) fn processed(&self) -> usize {
        self.summary
            .transformed_count
            .saturating_add(self.summary.analyzed_count)
            .saturating_add(self.summary.no_change_count)
            .saturating_add(self.summary.error_count)
            .saturating_add(self.summary.skipped_count)
    }
}
pub(super) fn history_expiry(record: &ReplaceBackupRecord) -> Option<u64> {
    if record.operation_kind == "batchScript"
        && !record.files.iter().any(|f| f.backup_node.is_some())
    {
        None
    } else {
        Some(record.expires_at_millis)
    }
}

pub(super) fn original_byte_limit(record: &ReplaceBackupRecord) -> u64 {
    if record.operation_kind == "batchScript" {
        super::batch_read::MAX_BATCH_BYTES
    } else {
        super::search_read::MAX_SEARCH_BYTES
    }
}
