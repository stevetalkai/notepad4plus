use super::{
    paths::Node,
    replace_backup_store::{PreparedReplaceRun, ReplaceBackupStore},
    replace_execution_models::{
        ReplaceExecutionFailure, ReplaceExecutionFile, ReplaceExecutionResult,
    },
    replace_matcher::ReplaceMatcher,
    replace_plan::{ReplacePlan, ReplacePlannedFile},
    replace_write::{write_with_hook, ReplaceWriteError, WriteStage},
    search_read::cancelled,
};
use crate::files::{decode_file_bytes, FileError, FileSessions};
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ExecutionStage {
    AfterBackup,
    BeforeFile(usize),
    BeforeCommit(usize),
    BeforeRename(usize),
    AfterWriteAttempt(usize),
    AfterFile(usize),
}

pub(super) fn execute_plan(
    plan: &ReplacePlan,
    backup: &ReplaceBackupStore,
    files: &FileSessions,
    cancel: &AtomicBool,
    mut hook: impl FnMut(ExecutionStage),
    mut on_write: impl FnMut(&ReplacePlannedFile, Option<&Node>) -> Result<Vec<String>, FileError>,
) -> ReplaceExecutionResult {
    let mut result = ReplaceExecutionResult {
        workspace_id: plan.info.workspace_id.clone(),
        preview_id: plan.info.preview_id.clone(),
        run_id: None,
        planned_files: plan.files.len(),
        total_matches: plan.files.iter().map(|file| file.summary.match_count).sum(),
        written_matches: 0,
        written_files: vec![],
        failed_files: vec![],
        cancelled: false,
        error: None,
        history_saved: true,
        refresh_directory_ids: vec![],
    };
    let mut prepared = None;
    let operation = (|| {
        plan.validate(cancel, |_| {})?;
        if plan.files.is_empty() {
            return Ok(());
        }
        result.history_saved = false;
        let run = backup.prepare(plan, cancel)?;
        result.history_saved = true;
        result.run_id = Some(run.record.id.clone());
        prepared = Some(run);
        hook(ExecutionStage::AfterBackup);
        // Every backup must exist before the first original is touched. Recheck
        // the whole retained plan: an early backup can have become stale later.
        plan.validate(cancel, |_| {})?;
        let run = prepared.as_mut().expect("prepared complete batch");
        let mut matcher = ReplaceMatcher::new(
            &plan.info.query,
            &plan.info.replacement,
            plan.info.match_case,
            plan.info.whole_word,
            plan.info.is_regex,
        )?;
        for (index, file) in plan.files.iter().enumerate() {
            hook(ExecutionStage::BeforeFile(index));
            cancelled(cancel)?;
            let bytes = run.file_bytes(index)?;
            let decoded = decode_file_bytes(&bytes, None)?;
            let replaced = matcher.transform(&decoded.text, cancel)?;
            if replaced.match_count != file.summary.match_count {
                return Err(FileError::new(
                    "workspaceReplaceUnavailable",
                    "match count changed",
                ));
            }
            // Ordinary/manual/automatic saves all hold this same file-state
            // mutex across their final disk check and commit. Hold it for
            // this file's staging/check/commit, without a workspace mutex.
            let mut file_guard = files.0.lock().map_err(|_| {
                FileError::new("state", "file state unavailable during replacement")
            })?;
            let write = write_with_hook(
                &plan.scope,
                &file.node,
                &file.raw_sha256,
                replaced.text.as_bytes(),
                cancel,
                |node, hash| {
                    run.mark_write_intent(index, node, hash)?;
                    Ok(())
                },
                |stage, _| match stage {
                    WriteStage::AfterCallback => hook(ExecutionStage::BeforeCommit(index)),
                    WriteStage::BeforeRename => hook(ExecutionStage::BeforeRename(index)),
                    _ => {}
                },
            );
            // Mark uncertain paths before releasing the save mutex. A queued
            // save must not enter a substituted parent while history is saved.
            if matches!(&write, Err(ReplaceWriteError::Uncertain(_))) {
                let path = plan.scope.root_path.join(&file.node.relative);
                for record in file_guard.values_mut().filter(|record| record.path == path) {
                    record.path_uncertain = true;
                    record.path_uncertain_code = "workspaceReplaceUncertain";
                }
            }
            drop(file_guard);
            hook(ExecutionStage::AfterWriteAttempt(index));
            match write {
                Ok(written) => {
                    // Report physical writes even if saving their final history
                    // or invalidating a cache subsequently fails.
                    result.written_matches += replaced.match_count;
                    result.written_files.push(ReplaceExecutionFile {
                        id: file.summary.id.clone(),
                        relative_path: file.summary.relative_path.clone(),
                        match_count: replaced.match_count,
                        document_ids: vec![],
                    });
                    let persisted = run.mark_written(index, &written.node, &written.raw_sha256);
                    let refreshed = on_write(file, Some(&written.node));
                    if let Ok(ids) = &refreshed {
                        result.written_files.last_mut().unwrap().document_ids = ids.clone();
                    }
                    if let Err(error) = persisted {
                        result.history_saved = false;
                        return Err(error);
                    }
                    refreshed?;
                    hook(ExecutionStage::AfterFile(index));
                }
                Err(error) => {
                    let (error, uncertain) = match error {
                        ReplaceWriteError::BeforeCommit(error) => (error, false),
                        ReplaceWriteError::Uncertain(error) => (error, true),
                    };
                    result.failed_files.push(ReplaceExecutionFailure {
                        id: file.summary.id.clone(),
                        relative_path: file.summary.relative_path.clone(),
                        uncertain,
                        error: error.clone(),
                    });
                    if let Err(history_error) = run.mark_failed(index, &error, uncertain) {
                        result.history_saved = false;
                        if uncertain {
                            let _ = on_write(file, None);
                        }
                        return Err(history_error);
                    }
                    if uncertain {
                        on_write(file, None)?;
                    }
                    // Stop after a failure. The remaining original files stay
                    // untouched, and backups for every planned file remain.
                    return Err(error);
                }
            }
        }
        Ok(())
    })();
    result.cancelled = cancel.load(Ordering::Acquire)
        || operation
            .as_ref()
            .is_err_and(|error: &FileError| error.code == "workspaceSearchCancelled");
    if let Err(error) = operation {
        result.error = Some(error);
    }
    finish_history(&mut prepared, &mut result);
    result
}

fn finish_history(prepared: &mut Option<PreparedReplaceRun>, result: &mut ReplaceExecutionResult) {
    let Some(run) = prepared else { return };
    if let Err(error) = run.finish(result.cancelled, result.error.as_ref()) {
        result.history_saved = false;
        // Preserve the work error when present; history_saved independently
        // communicates that final persistence also failed.
        if result.error.is_none() {
            result.error = Some(error);
        }
    }
}
