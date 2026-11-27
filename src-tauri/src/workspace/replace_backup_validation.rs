// Shared persisted-record validation. Schema 3 replacement records stay valid;
// batch records retain real script metadata and use the original 2 MB byte cap.
use super::{
    replace_backup_models::{
        original_byte_limit, BackupFileState, ReplaceBackupRecord, BACKUP_SCHEMA_VERSION,
    },
    replace_backup_store::{check_new_node, corrupt, valid_digest, valid_id},
};
use crate::files::{FileError, MAX_FILE_BYTES};
use std::{
    collections::HashSet,
    path::{Component, PathBuf},
};

pub fn validate_record(record: &ReplaceBackupRecord, id: &str) -> Result<(), FileError> {
    let root = record.root_native_path.to_path()?;
    let scope = record.scope_node.to_node()?;
    let batch = match record.operation_kind.as_str() {
        "workspaceReplace" => false,
        "batchScript" => true,
        _ => return Err(corrupt("unknown history operation")),
    };
    if batch {
        validate_batch(record)?;
    } else if record.batch.is_some() || record.batch_report.is_some() {
        return Err(corrupt("replacement record contains script metadata"));
    }
    if !batch
        && (!valid_digest(&record.replacement_sha256)
            || record.replacement_size_bytes > MAX_FILE_BYTES)
    {
        return Err(corrupt("invalid replacement template reference"));
    }
    if let Some(template) = &record.replacement_node {
        let template = template.to_node()?;
        if template.is_directory || template.relative != PathBuf::from(id).join("replacement.txt") {
            return Err(corrupt("invalid replacement template location"));
        }
    } else if record.prepared && !batch {
        return Err(corrupt("replacement template missing"));
    }
    if record.schema_version != BACKUP_SCHEMA_VERSION
        || record.id != id
        || !valid_id(id)
        || !root.is_absolute()
        || root
            .components()
            .any(|item| matches!(item, Component::ParentDir | Component::CurDir))
        || !scope.is_directory
        || (!batch && record.query.is_empty())
        || record.files.len() > record.planned_file_count
        || record.finished != record.finished_at_millis.is_some()
    {
        return Err(corrupt("invalid backup manifest"));
    }
    let mut paths_seen = HashSet::new();
    let mut ids = HashSet::new();
    let mut matches = 0_usize;
    for file in &record.files {
        let original = file.original_node.to_node()?;
        if !valid_id(&file.id)
            || !ids.insert(file.id.clone())
            || !paths_seen.insert(original.relative.clone())
            || original.is_directory
            || !original.relative.starts_with(&scope.relative)
            || !original.chain.starts_with(&scope.chain)
            || file.relative_path.to_path()? != original.relative
            || !valid_digest(&file.raw_sha256)
            || !valid_digest(&file.backup_sha256)
            || file.backup_sha256 != file.raw_sha256
            || file.size_bytes > original_byte_limit(record)
        {
            return Err(corrupt("invalid backed-up file"));
        }
        if let Some(backup) = &file.backup_node {
            let backup = backup.to_node()?;
            let expected = PathBuf::from(id)
                .join("files")
                .join(format!("{}.bin", file.id));
            if backup.is_directory || backup.relative != expected {
                return Err(corrupt("invalid backup location"));
            }
        } else if (!batch && record.prepared) || file.state != BackupFileState::Failed {
            return Err(corrupt("backup identity missing"));
        }
        if matches!(
            file.state,
            BackupFileState::Failed | BackupFileState::Uncertain
        ) && file.error.is_none()
        {
            return Err(corrupt("failure detail missing"));
        }
        if let Some(sha256) = &file.new_sha256 {
            if !valid_digest(sha256) {
                return Err(corrupt("invalid output digest"));
            }
        }
        for node in [&file.intended_node, &file.written_node]
            .into_iter()
            .flatten()
        {
            check_new_node(
                file,
                &node.to_node()?,
                file.new_sha256
                    .as_deref()
                    .ok_or_else(|| corrupt("output digest missing"))?,
            )?;
        }
        if matches!(
            file.state,
            BackupFileState::Writing | BackupFileState::Written
        ) && (file.intended_node.is_none() || file.new_sha256.is_none())
        {
            return Err(corrupt("write intent missing"));
        }
        if file.state == BackupFileState::Written
            && (file.written_node.is_none() || file.written_node != file.intended_node)
        {
            return Err(corrupt("written identity differs from intent"));
        }
        super::replace_history_restore_state::validate_restore_file(record, file)?;
        matches = matches
            .checked_add(file.match_count)
            .ok_or_else(|| corrupt("match count overflow"))?;
    }
    if record.modified_count
        != record
            .files
            .iter()
            .filter(|file| file.state == BackupFileState::Written)
            .count()
        || (record.prepared
            && !batch
            && (record.files.len() != record.planned_file_count || matches != record.total_matches))
    {
        return Err(corrupt("inconsistent backup counts"));
    }
    super::batch_record::validate_reference(record)?;
    super::replace_history_cleanup_state::validate_cleanup(record)?;
    Ok(())
}

fn validate_batch(record: &ReplaceBackupRecord) -> Result<(), FileError> {
    let batch = record
        .batch
        .as_ref()
        .ok_or_else(|| corrupt("script metadata missing"))?;
    let summary = &batch.summary;
    let processed = summary
        .transformed_count
        .checked_add(summary.analyzed_count)
        .and_then(|n| n.checked_add(summary.no_change_count))
        .and_then(|n| n.checked_add(summary.error_count))
        .and_then(|n| n.checked_add(summary.skipped_count));
    if !matches!(batch.mode.as_str(), "preview" | "execution" | "apply")
        || batch.is_preview != (batch.mode == "preview")
        || (batch.is_preview && (!record.files.is_empty() || record.modified_count != 0))
        || batch.error_details.len() > 3
        || (batch.processed_files != 0 && Some(batch.processed_files) != processed)
        || batch.script_id.is_empty()
        || batch.script_name.is_empty()
        || !record.query.is_empty()
        || !record.replacement_sha256.is_empty()
        || record.replacement_size_bytes != 0
        || record.replacement_node.is_some()
        || record.match_case
        || record.whole_word
        || record.is_regex
        || record.total_matches != 0
        || record.files.iter().any(|f| f.match_count != 0)
        || summary.total_files != record.planned_file_count
        || processed.is_none_or(|n| n > summary.total_files)
        || !summary.elapsed_seconds.is_finite()
        || summary.elapsed_seconds < 0.0
    {
        return Err(corrupt("invalid script history metadata"));
    }
    Ok(())
}
