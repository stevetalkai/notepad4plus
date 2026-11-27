// Restart reconciliation confirms both inode/parent identities and raw bytes.
// It never writes a workspace file or treats an equal digest at a new inode as
// proof that an interrupted commit completed.
use super::{
    paths::{self, Identity, Node},
    replace_backup_manifest::stream_regular,
    replace_backup_models::{BackupError, BackupFileState, ReplaceBackupFile, RestoreFileState},
    replace_backup_store::{corrupt, now, PreparedReplaceRun},
    replace_native_path::StoredNode,
    search_read::{cancelled, verify_scope},
    search_scope::SearchScope,
};
use crate::files::{FileError, MAX_FILE_BYTES};
use std::{path::Path, sync::atomic::AtomicBool};

impl PreparedReplaceRun {
    pub(super) fn reconcile(
        &mut self,
        scope: &SearchScope,
        cancel: &AtomicBool,
    ) -> Result<(), FileError> {
        cancelled(cancel)?;
        verify_scope(scope)?;
        self.verify_location()?;
        if self.record.cleanup_intent.is_some() {
            return Ok(());
        }
        let mut next = self.record.clone();
        let previous_failures = next
            .files
            .iter()
            .filter(|file| failed_execution(file))
            .count();
        let mut changed = false;
        for file in &mut next.files {
            cancelled(cancel)?;
            let execution = matches!(
                file.state,
                BackupFileState::Writing | BackupFileState::Uncertain
            );
            let restore = matches!(
                file.restore_state,
                RestoreFileState::Writing | RestoreFileState::Uncertain
            );
            if !execution && !restore {
                continue;
            }
            let snapshot = current_snapshot(scope, &file.relative_path.to_path()?, cancel);
            if snapshot
                .as_ref()
                .err()
                .is_some_and(|error| error.code == "workspaceSearchCancelled")
            {
                return Err(snapshot.err().unwrap());
            }
            cancelled(cancel)?;
            let agrees = |stored: &Option<StoredNode>, digest: Option<&str>| {
                snapshot.as_ref().is_ok_and(|(node, actual)| {
                    stored.as_ref() == Some(&StoredNode::from_node(node))
                        && digest == Some(actual.as_str())
                })
            };
            if execution {
                let previous = (file.state, file.written_node.clone(), file.error.clone());
                if agrees(&file.intended_node, file.new_sha256.as_deref()) {
                    file.state = BackupFileState::Written;
                    file.written_node = file.intended_node.clone();
                    file.error = None;
                } else if snapshot.as_ref().is_ok_and(|(node, actual)| {
                    StoredNode::from_node(node) == file.original_node && actual == &file.raw_sha256
                }) {
                    file.state = BackupFileState::Failed;
                    file.error = Some(BackupError::from(&interrupted()));
                } else {
                    file.state = BackupFileState::Uncertain;
                    file.error = Some(BackupError::from(&uncertain()));
                }
                changed |= previous != (file.state, file.written_node.clone(), file.error.clone());
            }
            if restore {
                let previous = (
                    file.restore_state,
                    file.restored_node.clone(),
                    file.restored_at_millis,
                    file.restore_error.clone(),
                );
                if agrees(&file.restore_intended_node, file.restore_sha256.as_deref()) {
                    file.restore_state = RestoreFileState::Restored;
                    file.restored_node = file.restore_intended_node.clone();
                    file.restored_at_millis = Some(now()?);
                    file.restore_error = None;
                } else if agrees(&file.written_node, file.new_sha256.as_deref()) {
                    file.restore_state = RestoreFileState::Failed;
                    file.restore_error = Some(BackupError::from(&interrupted()));
                } else {
                    file.restore_state = RestoreFileState::Uncertain;
                    file.restore_error = Some(BackupError::from(&uncertain()));
                }
                changed |= previous
                    != (
                        file.restore_state,
                        file.restored_node.clone(),
                        file.restored_at_millis,
                        file.restore_error.clone(),
                    );
            }
        }
        if !next.finished {
            // An inactive unfinished record came from a process that stopped.
            // Preserve its existing expiry, so reopening cannot extend retention.
            next.finished = true;
            next.finished_at_millis = Some(now()?);
            next.cancelled = true;
            next.error = Some(BackupError::from(&interrupted()));
            changed = true;
        }
        next.modified_count = next
            .files
            .iter()
            .filter(|file| file.state == BackupFileState::Written)
            .count();
        if let Some(batch) = next.batch.as_mut().filter(|batch| !batch.is_preview) {
            let current_failures = next
                .files
                .iter()
                .filter(|file| failed_execution(file))
                .count();
            batch.summary.transformed_count = next.modified_count;
            batch.summary.error_count = batch
                .summary
                .error_count
                .saturating_sub(previous_failures)
                .saturating_add(current_failures);
        }
        cancelled(cancel)?;
        verify_scope(scope)?;
        self.verify_location()?;
        if changed {
            self.persist_record(next)?;
        }
        Ok(())
    }
}

pub(super) fn current_snapshot(
    scope: &SearchScope,
    relative: &Path,
    cancel: &AtomicBool,
) -> Result<(Node, String), FileError> {
    cancelled(cancel)?;
    verify_scope(scope)?;
    let node = paths::file_node(&scope.root, relative)?;
    let parent_node = Node {
        relative: relative
            .parent()
            .ok_or_else(|| corrupt("file has no parent"))?
            .to_owned(),
        chain: node.chain[..node.chain.len() - 1].to_vec(),
        is_directory: true,
    };
    let parent = paths::open_directory(&scope.root, &parent_node)?;
    let name = &node
        .chain
        .last()
        .ok_or_else(|| corrupt("file has no identity"))?
        .0;
    let (digest, metadata) = stream_regular(&parent, name, MAX_FILE_BYTES, Some(cancel), |_| {})?;
    if node.chain.last().map(|item| item.1) != Some(Identity::of(&metadata))
        || paths::file_node(&scope.root, relative)? != node
    {
        return Err(uncertain());
    }
    verify_scope(scope)?;
    cancelled(cancel)?;
    Ok((node, digest))
}

fn interrupted() -> FileError {
    FileError::new(
        "workspaceReplaceInterrupted",
        "interrupted replace operation",
    )
}

fn failed_execution(file: &ReplaceBackupFile) -> bool {
    matches!(
        file.state,
        BackupFileState::Failed | BackupFileState::Uncertain
    ) && !file.error.as_ref().is_some_and(|error| {
        matches!(
            error.code.as_str(),
            "scriptCancelled" | "workspaceSearchCancelled"
        )
    })
}
fn uncertain() -> FileError {
    FileError::new(
        "workspaceReplaceUncertain",
        "current file differs from persisted identities or bytes",
    )
}
