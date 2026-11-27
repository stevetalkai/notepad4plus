// Recovery state extends schema 3 with defaults. Original execution counts and
// cancellation remain immutable when restoring a finished run.
use super::{
    paths::Node,
    replace_backup_models::{
        BackupError, BackupFileState, ReplaceBackupFile, ReplaceBackupRecord, RestoreFileState,
    },
    replace_backup_store::{check_new_node, corrupt, now, PreparedReplaceRun},
    replace_native_path::StoredNode,
};
use crate::files::FileError;

impl PreparedReplaceRun {
    pub fn mark_restore_intent(
        &mut self,
        index: usize,
        node: &Node,
        sha256: &str,
    ) -> Result<(), FileError> {
        let mut next = self.restore_record()?;
        let file = next
            .files
            .get_mut(index)
            .ok_or_else(|| corrupt("unknown restore file"))?;
        if file.state != BackupFileState::Written
            || !matches!(
                file.restore_state,
                RestoreFileState::None | RestoreFileState::Failed
            )
        {
            return Err(corrupt("file is not ready for restoration"));
        }
        check_new_node(file, node, sha256)?;
        if sha256 != file.raw_sha256 {
            return Err(corrupt("restore digest differs from original"));
        }
        file.restore_state = RestoreFileState::Writing;
        file.restore_intended_node = Some(StoredNode::from_node(node));
        file.restore_sha256 = Some(sha256.to_owned());
        file.restore_error = None;
        self.persist_record(next)
    }

    pub fn mark_restored(
        &mut self,
        index: usize,
        node: &Node,
        sha256: &str,
    ) -> Result<(), FileError> {
        let mut next = self.restore_record()?;
        let file = next
            .files
            .get_mut(index)
            .ok_or_else(|| corrupt("unknown restore file"))?;
        check_new_node(file, node, sha256)?;
        if file.state != BackupFileState::Written
            || file.restore_state != RestoreFileState::Writing
            || file.restore_intended_node.as_ref() != Some(&StoredNode::from_node(node))
            || file.restore_sha256.as_deref() != Some(sha256)
            || sha256 != file.raw_sha256
        {
            return Err(corrupt("restoration differs from persisted intent"));
        }
        file.restore_state = RestoreFileState::Restored;
        file.restored_node = Some(StoredNode::from_node(node));
        file.restored_at_millis = Some(now()?);
        file.restore_error = None;
        self.persist_record(next)
    }

    pub fn mark_restore_failed(
        &mut self,
        index: usize,
        error: &FileError,
        uncertain: bool,
    ) -> Result<(), FileError> {
        let mut next = self.restore_record()?;
        let file = next
            .files
            .get_mut(index)
            .ok_or_else(|| corrupt("unknown restore file"))?;
        if file.state != BackupFileState::Written
            || !matches!(
                file.restore_state,
                RestoreFileState::None | RestoreFileState::Failed | RestoreFileState::Writing
            )
        {
            return Err(corrupt("invalid restoration failure transition"));
        }
        file.restore_state = if uncertain {
            RestoreFileState::Uncertain
        } else {
            RestoreFileState::Failed
        };
        file.restore_error = Some(BackupError::from(error));
        self.persist_record(next)
    }

    fn restore_record(&self) -> Result<ReplaceBackupRecord, FileError> {
        if !self.record.prepared || !self.record.finished || self.record.cleanup_intent.is_some() {
            return Err(corrupt("prepared finished history required"));
        }
        Ok(self.record.clone())
    }
}

pub(super) fn validate_restore_file(
    record: &ReplaceBackupRecord,
    file: &ReplaceBackupFile,
) -> Result<(), FileError> {
    let state = file.restore_state;
    if state != RestoreFileState::None
        && (!record.prepared || !record.finished || file.state != BackupFileState::Written)
    {
        return Err(corrupt("restore state requires finished written file"));
    }
    if let Some(digest) = &file.restore_sha256 {
        if digest != &file.raw_sha256 {
            return Err(corrupt("restore digest differs from original"));
        }
    }
    for node in [&file.restore_intended_node, &file.restored_node]
        .into_iter()
        .flatten()
    {
        check_new_node(
            file,
            &node.to_node()?,
            file.restore_sha256
                .as_deref()
                .ok_or_else(|| corrupt("restore digest missing"))?,
        )?;
    }
    if matches!(
        state,
        RestoreFileState::Writing | RestoreFileState::Restored
    ) && (file.restore_intended_node.is_none() || file.restore_sha256.is_none())
    {
        return Err(corrupt("restore intent missing"));
    }
    if state == RestoreFileState::Restored
        && (file.restored_node.is_none()
            || file.restored_node != file.restore_intended_node
            || file.restored_at_millis.is_none())
    {
        return Err(corrupt("restored identity differs from intent"));
    }
    if state != RestoreFileState::Restored
        && (file.restored_node.is_some() || file.restored_at_millis.is_some())
    {
        return Err(corrupt("unexpected restored identity"));
    }
    if matches!(
        state,
        RestoreFileState::Failed | RestoreFileState::Uncertain
    ) && file.restore_error.is_none()
    {
        return Err(corrupt("restore failure detail missing"));
    }
    if state == RestoreFileState::None
        && (file.restore_intended_node.is_some()
            || file.restore_sha256.is_some()
            || file.restore_error.is_some())
    {
        return Err(corrupt("unexpected restore fields"));
    }
    Ok(())
}
