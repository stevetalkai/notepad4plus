use super::{
    creation_paths, paths,
    replace_backup_store::PreparedReplaceRun,
    search_read::{cancelled, verify_scope},
    search_scope::SearchScope,
};
use crate::files::{decode_file_bytes, FileError, MAX_FILE_BYTES};
use serde::Serialize;
use std::{io::Read, sync::atomic::AtomicBool};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceHistoryPreview {
    pub workspace_id: String,
    pub run_id: String,
    pub file_id: String,
    pub name: String,
    pub relative_path: String,
    pub backup_text: String,
    pub current_text: String,
}

pub(super) fn read_history_file(
    scope: &SearchScope,
    run: &PreparedReplaceRun,
    file_id: &str,
    cancel: &AtomicBool,
) -> Result<ReplaceHistoryPreview, FileError> {
    cancelled(cancel)?;
    verify_scope(scope)?;
    if run.record.root_native_path.to_path()? != scope.root_path
        || run.record.root_identity != scope.root_identity
    {
        return Err(FileError::new("workspaceReplaceHistoryRoot", ""));
    }
    let index = run
        .record
        .files
        .iter()
        .position(|file| file.id == file_id)
        .ok_or_else(|| FileError::new("workspaceReplaceBackupCorrupt", "unknown backup file"))?;
    let stored = &run.record.files[index];
    let relative = stored.relative_path.to_path()?;
    let backup = run.file_bytes_with_cancel(index, cancel)?;
    // Compare with the current disk file, including later user changes. A
    // fresh checked node authorizes only this read, never restoration.
    let node = paths::file_node(&scope.root, &relative)?;
    let (mut input, before) = creation_paths::source(&scope.root, &node)?;
    if before.len() > MAX_FILE_BYTES {
        return Err(FileError::new("tooLarge", ""));
    }
    let mut bytes = Vec::with_capacity(before.len() as usize);
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        cancelled(cancel)?;
        let count = input.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        if bytes.len() as u64 + count as u64 > MAX_FILE_BYTES {
            return Err(FileError::new("tooLarge", ""));
        }
        bytes.extend_from_slice(&buffer[..count]);
    }
    creation_paths::require_source(&scope.root, &node, &input, &before)?;
    if bytes.len() as u64 != before.len() {
        return Err(paths::changed());
    }
    verify_scope(scope)?;
    cancelled(cancel)?;
    let backup_text = decode_file_bytes(&backup, None)?.text;
    let current_text = decode_file_bytes(&bytes, None)?.text;
    cancelled(cancel)?;
    Ok(ReplaceHistoryPreview {
        workspace_id: scope.workspace_id.clone(),
        run_id: run.record.id.clone(),
        file_id: stored.id.clone(),
        name: relative
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        relative_path: relative.to_string_lossy().into_owned(),
        backup_text,
        current_text,
    })
}

#[cfg(test)]
#[path = "replace_history_preview_tests.rs"]
mod tests;
