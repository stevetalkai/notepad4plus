// Immutable JSON-lines reports share the verified R06 ledger and cleanup.
// Bodies, script source, clipboard text and logs are never persisted here.
use super::{
    batch_record::{BatchHistoryResult, BatchReportReference, REPORT_NAME},
    paths::{self, Identity},
    replace_backup_manifest::stream_regular,
    replace_backup_store::{backup_error, corrupt, valid_id, PreparedReplaceRun},
    replace_history_cleanup_state::CleanupState,
    replace_native_path::StoredNode,
    replace_write_platform::temp_options,
    search_read::cancelled,
};
use crate::files::FileError;
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{File, OpenOptions};
use sha2::{Digest, Sha256};
use std::{
    ffi::OsStr,
    io::{BufRead, BufReader, Read, Write},
    sync::atomic::AtomicBool,
};

const PAGE_BYTES: usize = 8 * 1024 * 1024;

impl PreparedReplaceRun {
    pub fn attach_batch_report(
        &mut self,
        count: usize,
        cancel: &AtomicBool,
        mut next_row: impl FnMut(usize) -> Result<BatchHistoryResult, FileError>,
    ) -> Result<(), FileError> {
        if self.record.operation_kind != "batchScript"
            || self.record.batch_report.is_some()
            || self.record.finished
        {
            return Err(corrupt("report registration unavailable"));
        }
        let backup_ids: std::collections::HashSet<_> = self
            .record
            .files
            .iter()
            .filter(|f| f.backup_node.is_some())
            .map(|f| f.id.as_str())
            .collect();
        let directory = self.verify_location()?;
        let mut output = directory
            .open_with(REPORT_NAME, &temp_options())
            .map_err(backup_error)?;
        let node = paths::file_node(&self.store, &self.run_node.relative.join(REPORT_NAME))?;
        if node.chain.last().map(|p| p.1) != Some(Identity::of(&output.metadata()?)) {
            return Err(corrupt("report identity changed"));
        }
        let mut hash = Sha256::new();
        let mut size = 0u64;
        for index in 0..count {
            cancelled(cancel)?;
            let row = next_row(index)?;
            validate_row(&row, &backup_ids)?;
            let bytes = serde_json::to_vec(&row).map_err(backup_error)?;
            size = size
                .checked_add(bytes.len() as u64)
                .and_then(|n| n.checked_add(1))
                .ok_or_else(|| corrupt("report size overflow"))?;
            for chunk in bytes.chunks(64 * 1024) {
                cancelled(cancel)?;
                output.write_all(chunk).map_err(backup_error)?;
                hash.update(chunk);
            }
            output.write_all(b"\n").map_err(backup_error)?;
            hash.update(b"\n");
        }
        output.sync_all().map_err(backup_error)?;
        cancelled(cancel)?;
        let digest = format!("{:x}", hash.finalize());
        let (verified, metadata) = stream_regular(
            &directory,
            OsStr::new(REPORT_NAME),
            size,
            Some(cancel),
            |_| {},
        )?;
        if verified != digest
            || metadata.len() != size
            || !paths::same_contents_metadata(&metadata, &output.metadata()?)
            || paths::file_node(&self.store, &node.relative)? != node
        {
            return Err(corrupt("report changed after write"));
        }
        let mut record = self.record.clone();
        record.batch_report = Some(BatchReportReference {
            node: StoredNode::from_node(&node),
            sha256: digest,
            size_bytes: size,
            count,
        });
        self.persist_record(record)
    }

    pub fn verify_batch_report(&self, cancel: &AtomicBool) -> Result<(), FileError> {
        self.batch_report_page(0, false, cancel).map(|_| ())
    }

    pub fn batch_report_page(
        &self,
        offset: usize,
        collect: bool,
        cancel: &AtomicBool,
    ) -> Result<Vec<BatchHistoryResult>, FileError> {
        let Some(reference) = &self.record.batch_report else {
            return Ok(vec![]);
        };
        if offset > reference.count {
            return Err(FileError::new(
                "workspaceBatchHistory",
                "invalid report offset",
            ));
        }
        let backup_ids: std::collections::HashSet<_> = self
            .record
            .files
            .iter()
            .filter(|f| f.backup_node.is_some())
            .map(|f| f.id.as_str())
            .collect();
        let directory = self.verify_location()?;
        let node = reference.node.to_node()?;
        if let Some(intent) = &self.record.cleanup_intent {
            if intent
                .files
                .iter()
                .find(|f| f.id == "report")
                .is_some_and(|f| matches!(f.state, CleanupState::Removing | CleanupState::Removed))
            {
                match directory.symlink_metadata(REPORT_NAME) {
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
                    _ => {}
                }
            }
        }
        if paths::file_node(&self.store, &node.relative)? != node {
            return Err(corrupt("report node changed"));
        }
        let mut options = OpenOptions::new();
        options.read(true).follow(FollowSymlinks::No);
        #[cfg(unix)]
        {
            use cap_std::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NONBLOCK);
        }
        let file = directory.open_with(REPORT_NAME, &options)?;
        let before = file.metadata()?;
        paths::reject_link(&before)?;
        if !before.is_file()
            || before.len() != reference.size_bytes
            || node.chain.last().map(|p| p.1) != Some(Identity::of(&before))
        {
            return Err(corrupt("report metadata changed"));
        }
        let mut reader = BufReader::new(HashReader {
            file: (&file).take(reference.size_bytes + 1),
            hash: Sha256::new(),
            bytes: 0,
            last: None,
            cancel,
        });
        let mut count = 0usize;
        let mut rows = vec![];
        let mut page_bytes = 0usize;
        loop {
            cancelled(cancel)?;
            let selected = collect
                && count >= offset
                && rows.len() < super::batch_record::RESULT_PAGE_SIZE
                && page_bytes < PAGE_BYTES;
            if selected {
                let mut bytes = Vec::new();
                let read = reader.read_until(b'\n', &mut bytes);
                cancelled(cancel)?;
                if read.map_err(backup_error)? == 0 {
                    break;
                }
                if bytes.last() != Some(&b'\n') {
                    return Err(corrupt("incomplete report row"));
                }
                let row: BatchHistoryResult =
                    serde_json::from_slice(&bytes).map_err(|_| corrupt("invalid report row"))?;
                validate_row(&row, &backup_ids)?;
                // One valid row is always delivered, even above the soft budget.
                // If it would exceed a nonempty page, leave it for the next page.
                if rows.is_empty() || page_bytes.saturating_add(bytes.len()) <= PAGE_BYTES {
                    page_bytes = page_bytes.saturating_add(bytes.len());
                    rows.push(row);
                } else {
                    page_bytes = PAGE_BYTES;
                }
            } else {
                let read = reader.skip_until(b'\n');
                cancelled(cancel)?;
                if read.map_err(backup_error)? == 0 {
                    break;
                }
            }
            count = count
                .checked_add(1)
                .ok_or_else(|| corrupt("report count overflow"))?;
        }
        let stream = reader.into_inner();
        if (reference.size_bytes != 0 && stream.last != Some(b'\n'))
            || count != reference.count
            || stream.bytes != reference.size_bytes
            || format!("{:x}", stream.hash.finalize()) != reference.sha256
            || !paths::same_contents_metadata(&before, &file.metadata()?)
            || !paths::same_contents_metadata(&before, &directory.symlink_metadata(REPORT_NAME)?)
            || paths::file_node(&self.store, &node.relative)? != node
        {
            return Err(corrupt("report content changed"));
        }
        self.verify_location()?;
        Ok(rows)
    }
}

struct HashReader<'a> {
    file: std::io::Take<&'a File>,
    hash: Sha256,
    bytes: u64,
    last: Option<u8>,
    cancel: &'a AtomicBool,
}
impl Read for HashReader<'_> {
    fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
        if self.cancel.load(std::sync::atomic::Ordering::Acquire) {
            return Err(std::io::Error::other("report cancelled"));
        }
        let count = self.file.read(bytes)?;
        self.hash.update(&bytes[..count]);
        if count != 0 {
            self.last = Some(bytes[count - 1]);
        }
        self.bytes = self
            .bytes
            .checked_add(count as u64)
            .ok_or_else(|| std::io::Error::other("report overflow"))?;
        Ok(count)
    }
}

fn validate_row(
    row: &BatchHistoryResult,
    backup_ids: &std::collections::HashSet<&str>,
) -> Result<(), FileError> {
    if !valid_id(&row.id)
        || row.file_name.is_empty()
        || row.relative_path.is_empty()
        || row.diagnostics.len() > crate::scripts::protocol::MAX_DIAGNOSTICS
        || row
            .backup_file_id
            .as_ref()
            .is_some_and(|id| id != &row.id || !backup_ids.contains(id.as_str()))
    {
        return Err(corrupt("invalid persisted report identity"));
    }
    for diagnostic in &row.diagnostics {
        if diagnostic.line.unsigned_abs() > crate::scripts::protocol::MAX_SAFE_INTEGER as u64
            || diagnostic.start_column.unsigned_abs()
                > crate::scripts::protocol::MAX_SAFE_INTEGER as u64
            || diagnostic.end_column.unsigned_abs()
                > crate::scripts::protocol::MAX_SAFE_INTEGER as u64
        {
            return Err(corrupt("invalid report coordinate"));
        }
    }
    Ok(())
}
