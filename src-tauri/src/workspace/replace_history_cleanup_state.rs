// Cleanup progress is saved before removal. Only an explicitly Removing/Removed
// original node may be absent on restart; arbitrary missing files stay corrupt.
use super::{
    paths::{Identity, Node},
    replace_backup_models::ReplaceBackupRecord,
    replace_backup_store::corrupt,
    replace_native_path::StoredNode,
};
use crate::files::{FileError, MAX_FILE_BYTES};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CleanupState {
    Pending,
    Removing,
    Removed,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CleanupFile {
    pub id: String,
    pub node: StoredNode,
    pub sha256: String,
    pub limit_bytes: u64,
    pub state: CleanupState,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CleanupIntent {
    pub files_directory: StoredNode,
    pub directory_state: CleanupState,
    pub files: Vec<CleanupFile>,
}

pub(super) fn check_storage_anchors(
    record: &ReplaceBackupRecord,
    identity: Identity,
    run: &Node,
) -> Result<(), FileError> {
    if record
        .storage_identity
        .is_some_and(|expected| expected != identity)
    {
        return Err(corrupt("backup storage identity changed"));
    }
    let mut anchored = false;
    if let Some(saved) = &record.run_node {
        if saved.to_node()? != *run {
            return Err(corrupt("backup run directory changed"));
        }
        anchored = true;
    }
    for saved in record
        .replacement_node
        .iter()
        .chain(record.files_node.iter())
        .chain(record.batch_report.iter().map(|r| &r.node))
        .chain(
            record
                .files
                .iter()
                .filter_map(|file| file.backup_node.as_ref()),
        )
    {
        let node = saved.to_node()?;
        if !node.chain.starts_with(&run.chain) || !node.relative.starts_with(&run.relative) {
            return Err(corrupt("stored backup run identity differs"));
        }
        anchored = true;
    }
    if !anchored {
        return Err(corrupt(
            "legacy early record has no directory identity anchor",
        ));
    }
    Ok(())
}

pub(super) fn saved_files_node(record: &ReplaceBackupRecord) -> Result<Node, FileError> {
    if let Some(node) = &record.files_node {
        return node.to_node();
    }
    let backup = record
        .files
        .iter()
        .find_map(|file| file.backup_node.as_ref())
        .ok_or_else(|| corrupt("legacy files directory has no identity anchor"))?
        .to_node()?;
    Ok(Node {
        relative: PathBuf::from(&record.id).join("files"),
        chain: backup.chain[..2].to_vec(),
        is_directory: true,
    })
}

pub(super) fn validate_cleanup(record: &ReplaceBackupRecord) -> Result<(), FileError> {
    let expected_run = Path::new(&record.id);
    if let Some(node) = &record.run_node {
        let node = node.to_node()?;
        if !node.is_directory || node.relative != expected_run {
            return Err(corrupt("invalid run identity anchor"));
        }
    }
    if let Some(node) = &record.files_node {
        let node = node.to_node()?;
        if !node.is_directory || node.relative != expected_run.join("files") {
            return Err(corrupt("invalid files directory anchor"));
        }
        if let Some(run) = &record.run_node {
            if !node.chain.starts_with(&run.to_node()?.chain) {
                return Err(corrupt("files directory anchor differs from run"));
            }
        }
        for backup in record
            .files
            .iter()
            .filter_map(|file| file.backup_node.as_ref())
        {
            if !backup.to_node()?.chain.starts_with(&node.chain) {
                return Err(corrupt("backup differs from files directory anchor"));
            }
        }
    }
    let Some(intent) = &record.cleanup_intent else {
        return Ok(());
    };
    if !record.finished {
        return Err(corrupt("cleanup requires finished history"));
    }
    let directory = intent.files_directory.to_node()?;
    if directory != saved_files_node(record)? {
        return Err(corrupt("cleanup directory identity differs"));
    }
    let mut by_id = HashMap::new();
    for item in &intent.files {
        if by_id.insert(item.id.as_str(), item).is_some() {
            return Err(corrupt("duplicate cleanup id"));
        }
    }
    let mut expected = 0;
    for file in &record.files {
        if let Some(backup) = &file.backup_node {
            expected += 1;
            let item = by_id
                .get(file.id.as_str())
                .ok_or_else(|| corrupt("cleanup backup missing"))?;
            if &item.node != backup
                || item.sha256 != file.backup_sha256
                || item.limit_bytes != super::replace_backup_models::original_byte_limit(record)
            {
                return Err(corrupt("cleanup backup differs from original record"));
            }
        }
    }
    if let Some(template) = &record.replacement_node {
        expected += 1;
        let item = by_id
            .get("replacement")
            .ok_or_else(|| corrupt("cleanup template missing"))?;
        if &item.node != template
            || item.sha256 != record.replacement_sha256
            || item.limit_bytes != MAX_FILE_BYTES
        {
            return Err(corrupt("cleanup template differs from original record"));
        }
    }
    if let Some(report) = &record.batch_report {
        expected += 1;
        let item = by_id
            .get("report")
            .ok_or_else(|| corrupt("cleanup report missing"))?;
        if item.node != report.node
            || item.sha256 != report.sha256
            || item.limit_bytes != report.size_bytes
        {
            return Err(corrupt("cleanup report differs from original record"));
        }
    }
    if intent.files.len() != expected {
        return Err(corrupt("unregistered cleanup file"));
    }
    for item in &intent.files {
        let node = item.node.to_node()?;
        if node.is_directory || !node.relative.starts_with(expected_run) {
            return Err(corrupt("invalid cleanup location"));
        }
    }
    if intent.directory_state != CleanupState::Pending
        && intent
            .files
            .iter()
            .any(|item| item.state != CleanupState::Removed)
    {
        return Err(corrupt("cleanup directory intent precedes file removals"));
    }
    Ok(())
}
