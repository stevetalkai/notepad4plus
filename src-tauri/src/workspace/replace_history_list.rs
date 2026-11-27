// Source: fixed main BatchRunHistoryStore: seven days, ten records per root.
// Active records are skipped before opening their partially persisted manifests.
use super::{
    paths::{self, Identity},
    replace_backup_models::{BackupFileState, RestoreFileState},
    replace_backup_store::{open_store, valid_id, PreparedReplaceRun, ReplaceBackupStore},
    replace_history_active::is_active,
    replace_history_models::{
        HistoryError, ReplaceHistoryFile, ReplaceHistoryList, ReplaceHistoryRun,
    },
    search_read::{cancelled, verify_scope},
    search_scope::SearchScope,
};
use crate::files::FileError;
use cap_std::fs::Dir;
use std::{
    io::ErrorKind,
    sync::{atomic::AtomicBool, Arc},
};

type HistoryEntries = Option<(Arc<Dir>, Identity, Vec<String>)>;

impl ReplaceBackupStore {
    pub fn list_history(
        &self,
        scope: &SearchScope,
        cancel: &AtomicBool,
        now_millis: u64,
    ) -> Result<ReplaceHistoryList, FileError> {
        let pruned = self.prune_history(scope, cancel, now_millis)?;
        let mut warnings = pruned.warnings;
        let mut runs = vec![];
        if let Some((_, _, ids)) = self.history_entries(scope, cancel)? {
            for id in ids {
                cancelled(cancel)?;
                match self.load_run(scope, &id, cancel) {
                    Ok(run) => runs.push(display_run(&run, cancel, now_millis, &mut warnings)?),
                    Err(error)
                        if matches!(
                            error.code,
                            "workspaceReplaceHistoryRoot" | "workspaceReplaceBusy"
                        ) => {}
                    Err(error) if error.code == "workspaceSearchCancelled" => return Err(error),
                    Err(error) => warnings.push(safe_warning(&id, error.code)),
                }
            }
        }
        runs.sort_by(|a, b| {
            b.created_at_millis
                .cmp(&a.created_at_millis)
                .then_with(|| b.id.cmp(&a.id))
        });
        warnings.sort_by(|a, b| a.detail.cmp(&b.detail).then_with(|| a.code.cmp(b.code)));
        warnings.dedup_by(|a, b| a.detail == b.detail && a.code == b.code);
        verify_scope(scope)?;
        Ok(ReplaceHistoryList {
            workspace_id: scope.workspace_id.clone(),
            runs,
            warnings,
            pruned_runs: pruned.pruned_runs,
        })
    }

    pub(super) fn history_entries(
        &self,
        scope: &SearchScope,
        cancel: &AtomicBool,
    ) -> Result<HistoryEntries, FileError> {
        cancelled(cancel)?;
        verify_scope(scope)?;
        // A missing app-data store is empty history. This check grants no file access.
        match std::fs::symlink_metadata(&self.path) {
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
            Ok(_) => {}
        }
        let (store, identity) = open_store(&self.path, false, Some(scope.root_identity))?;
        let mut ids = vec![];
        for entry in store.entries()? {
            cancelled(cancel)?;
            let name = entry?.file_name();
            let Some(id) = name.to_str() else {
                continue;
            };
            if valid_id(id) && !is_active(identity, id)? {
                ids.push(id.to_owned());
            }
        }
        paths::root_is_current(&self.path, identity)?;
        ids.sort();
        Ok(Some((Arc::new(store), identity, ids)))
    }
}

pub(super) fn safe_warning(id: &str, code: &'static str) -> FileError {
    FileError::new(code, if valid_id(id) { id } else { "" })
}

fn display_run(
    run: &PreparedReplaceRun,
    cancel: &AtomicBool,
    now_millis: u64,
    warnings: &mut Vec<FileError>,
) -> Result<ReplaceHistoryRun, FileError> {
    let record = &run.record;
    let mut files = vec![];
    let mut restorable = 0;
    for (index, file) in record.files.iter().enumerate() {
        cancelled(cancel)?;
        let mut error = file
            .restore_error
            .as_ref()
            .or(file.error.as_ref())
            .map(|error| HistoryError {
                code: error.code.clone(),
            });
        let available = file.backup_node.is_some();
        let intact = if available {
            match run.file_bytes_with_cancel(index, cancel) {
                Ok(_) => true,
                Err(failure) if failure.code == "workspaceSearchCancelled" => return Err(failure),
                Err(_) => {
                    warnings.push(safe_warning(&record.id, "workspaceReplaceBackupCorrupt"));
                    error = Some(HistoryError {
                        code: "workspaceReplaceBackupCorrupt".into(),
                    });
                    false
                }
            }
        } else {
            false
        };
        if intact
            && record.cleanup_intent.is_none()
            && record.prepared
            && record.finished
            && record.expires_at_millis > now_millis
            && file.state == BackupFileState::Written
            && matches!(
                file.restore_state,
                RestoreFileState::None | RestoreFileState::Failed
            )
        {
            restorable += 1;
        }
        let state = match file.restore_state {
            RestoreFileState::Restored => "restored",
            RestoreFileState::Writing => "restoring",
            RestoreFileState::Uncertain => "restoreUncertain",
            RestoreFileState::Failed => "restoreFailed",
            RestoreFileState::None => match file.state {
                BackupFileState::BackedUp => "backedUp",
                BackupFileState::Writing => "writing",
                BackupFileState::Written => "written",
                BackupFileState::Failed => "failed",
                BackupFileState::Uncertain => "uncertain",
            },
        };
        files.push(ReplaceHistoryFile {
            id: file.id.clone(),
            relative_path: file.relative_path.to_path()?.to_string_lossy().into_owned(),
            state: state.into(),
            match_count: file.match_count,
            restored_at_millis: file.restored_at_millis,
            error,
        });
    }
    run.verify_location()?;
    Ok(ReplaceHistoryRun {
        id: record.id.clone(),
        operation_kind: record.operation_kind.clone(),
        batch: record.batch.clone().map(|mut batch| {
            batch.processed_files = batch.processed();
            batch
        }),
        batch_report_available: record.batch_report.is_some() && record.cleanup_intent.is_none(),
        query: record.query.clone(),
        created_at_millis: record.created_at_millis,
        finished_at_millis: record.finished_at_millis,
        expires_at_millis: super::replace_backup_models::history_expiry(record),
        planned_file_count: record.planned_file_count,
        total_matches: record.total_matches,
        modified_count: record.modified_count,
        cancelled: record.cancelled,
        finished: record.finished,
        active: false,
        restorable_files: restorable,
        error: record.error.as_ref().map(|error| HistoryError {
            code: error.code.clone(),
        }),
        files,
    })
}
