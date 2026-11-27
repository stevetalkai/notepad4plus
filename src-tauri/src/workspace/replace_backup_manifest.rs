// Backup manifests contain fixed references, never the potentially 64 MiB
// replacement body. Verification streams files through one bounded buffer.
use super::{
    paths::{self, Identity},
    replace_backup_models::ReplaceBackupRecord,
    replace_backup_store::{backup_error, corrupt, validate_record, PreparedReplaceRun},
    replace_native_path::StoredNode,
    replace_write_platform::{replace_existing, temp_options},
    search_read::cancelled,
};
use crate::files::{FileError, MAX_FILE_BYTES};
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, Metadata, OpenOptions};
use sha2::{Digest, Sha256};
use std::{
    ffi::OsStr,
    io::{Read, Write},
    path::PathBuf,
    sync::atomic::AtomicBool,
};

// Large queries remain legal; template text is stored separately once.
const MAX_MANIFEST_BYTES: u64 = 512 * 1024 * 1024;
const MANIFEST: &str = "manifest.json";
const REPLACEMENT: &str = "replacement.txt";

impl PreparedReplaceRun {
    pub(super) fn save_replacement(
        &self,
        bytes: &[u8],
        cancel: &AtomicBool,
    ) -> Result<StoredNode, FileError> {
        if bytes.len() as u64 > MAX_FILE_BYTES {
            return Err(FileError::new(
                "workspaceReplaceOutputTooLarge",
                "replacement exceeds file limit",
            ));
        }
        cancelled(cancel)?;
        let parent = self.verify_location()?;
        let mut file = parent
            .open_with(REPLACEMENT, &temp_options())
            .map_err(backup_error)?;
        for chunk in bytes.chunks(64 * 1024) {
            cancelled(cancel)?;
            file.write_all(chunk).map_err(backup_error)?;
        }
        file.sync_all().map_err(backup_error)?;
        let (checksum, metadata) = stream_regular(
            &parent,
            OsStr::new(REPLACEMENT),
            MAX_FILE_BYTES,
            Some(cancel),
            |_| {},
        )?;
        if checksum != self.record.replacement_sha256
            || metadata.len() != self.record.replacement_size_bytes
            || !paths::same_contents_metadata(&metadata, &file.metadata()?)
        {
            return Err(corrupt("replacement template changed during writing"));
        }
        self.verify_location()?;
        let node = paths::file_node(&self.store, &self.run_node.relative.join(REPLACEMENT))?;
        if node.chain.last().map(|item| item.1) != Some(Identity::of(&metadata)) {
            return Err(corrupt("replacement template identity changed"));
        }
        Ok(StoredNode::from_node(&node))
    }

    pub(super) fn verify_replacement(&self, cancel: &AtomicBool) -> Result<(), FileError> {
        let node = self
            .record
            .replacement_node
            .as_ref()
            .ok_or_else(|| corrupt("replacement template unavailable"))?
            .to_node()?;
        if node.relative != PathBuf::from(&self.record.id).join(REPLACEMENT)
            || paths::file_node(&self.store, &node.relative)? != node
        {
            return Err(corrupt("replacement template node changed"));
        }
        let parent = self.verify_location()?;
        let (checksum, metadata) = stream_regular(
            &parent,
            OsStr::new(REPLACEMENT),
            MAX_FILE_BYTES,
            Some(cancel),
            |_| {},
        )?;
        if metadata.len() != self.record.replacement_size_bytes
            || checksum != self.record.replacement_sha256
            || node.chain.last().map(|item| item.1) != Some(Identity::of(&metadata))
        {
            return Err(corrupt("replacement template bytes changed"));
        }
        self.verify_location()?;
        Ok(())
    }

    fn check_manifest(&self, parent: &Dir) -> Result<(), FileError> {
        match &self.manifest_stamp {
            Some((identity, expected)) => {
                let (checksum, metadata) = stream_regular(
                    parent,
                    OsStr::new(MANIFEST),
                    MAX_MANIFEST_BYTES,
                    None,
                    |_| {},
                )?;
                if Identity::of(&metadata) != *identity || checksum != *expected {
                    return Err(corrupt("manifest changed externally"));
                }
            }
            None => match parent.symlink_metadata(MANIFEST) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                _ => return Err(corrupt("manifest destination already exists")),
            },
        }
        Ok(())
    }

    pub fn persist_record(&mut self, mut next: ReplaceBackupRecord) -> Result<(), FileError> {
        if let Some(batch) = &mut next.batch {
            batch.processed_files = batch.processed();
        }
        validate_record(&next, &self.record.id)?;
        let parent = self.verify_location()?;
        self.check_manifest(&parent)?;
        let name = format!(".manifest-{}.tmp", uuid::Uuid::new_v4());
        let mut temporary = parent
            .open_with(&name, &temp_options())
            .map_err(backup_error)?;
        let mut writer = ManifestWriter {
            file: &mut temporary,
            digest: Sha256::new(),
            size: 0,
        };
        serde_json::to_writer(&mut writer, &next).map_err(backup_error)?;
        writer.flush().map_err(backup_error)?;
        let expected = format!("{:x}", writer.digest.finalize());
        temporary.sync_all().map_err(backup_error)?;
        let metadata = temporary.metadata()?;
        let current = parent.symlink_metadata(&name)?;
        if !paths::same_contents_metadata(&metadata, &current) {
            return Err(corrupt("temporary manifest replaced"));
        }
        self.verify_location()?;
        self.check_manifest(&parent)?;
        replace_existing(&parent, &temporary, OsStr::new(&name), OsStr::new(MANIFEST))
            .map_err(backup_error)?;
        let (checksum, committed) = stream_regular(
            &parent,
            OsStr::new(MANIFEST),
            MAX_MANIFEST_BYTES,
            None,
            |_| {},
        )?;
        if Identity::of(&committed) != Identity::of(&metadata) || checksum != expected {
            return Err(corrupt("manifest commit could not be verified"));
        }
        self.verify_location()?;
        self.manifest_stamp = Some((Identity::of(&committed), expected));
        self.record = next;
        Ok(())
    }
}

/// Read and hash one regular file using fixed memory; only the small JSON load
/// path supplies a collector. Template and manifest verification allocate no body.
pub fn stream_regular(
    parent: &Dir,
    name: &OsStr,
    limit: u64,
    cancel: Option<&AtomicBool>,
    mut collect: impl FnMut(&[u8]),
) -> Result<(String, Metadata), FileError> {
    let initial = parent.symlink_metadata(name)?;
    paths::reject_link(&initial)?;
    if !initial.is_file() || initial.len() > limit {
        return Err(corrupt("ordinary bounded backup file required"));
    }
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    #[cfg(unix)]
    {
        use cap_std::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK);
    }
    let mut file = parent.open_with(name, &options)?;
    let before = file.metadata()?;
    paths::reject_link(&before)?;
    if !paths::same_contents_metadata(&initial, &before) {
        return Err(corrupt("backup file changed before reading"));
    }
    let mut checksum = Sha256::new();
    let mut size = 0_u64;
    {
        let mut bounded = (&mut file).take(limit + 1);
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            if let Some(cancel) = cancel {
                cancelled(cancel)?;
            }
            let read = bounded.read(&mut buffer)?;
            if read == 0 {
                break;
            }
            size += read as u64;
            if size > limit {
                return Err(corrupt("backup file exceeds limit"));
            }
            checksum.update(&buffer[..read]);
            collect(&buffer[..read]);
        }
    }
    if let Some(cancel) = cancel {
        cancelled(cancel)?;
    }
    let after = file.metadata()?;
    let current = parent.symlink_metadata(name)?;
    paths::reject_link(&current)?;
    if size != after.len()
        || !paths::same_contents_metadata(&before, &after)
        || !paths::same_contents_metadata(&after, &current)
    {
        return Err(corrupt("backup file changed during reading"));
    }
    Ok((format!("{:x}", checksum.finalize()), after))
}

#[cfg(any(test, feature = "test-support"))]
pub(super) fn read_record(parent: &Dir, run_id: &str) -> Result<ReplaceBackupRecord, FileError> {
    read_record_stamped(parent, run_id, &AtomicBool::new(false)).map(|item| item.0)
}

pub(super) fn read_record_stamped(
    parent: &Dir,
    run_id: &str,
    cancel: &AtomicBool,
) -> Result<(ReplaceBackupRecord, (Identity, String)), FileError> {
    let mut bytes = Vec::new();
    let (checksum, metadata) = stream_regular(
        parent,
        OsStr::new(MANIFEST),
        MAX_MANIFEST_BYTES,
        Some(cancel),
        |chunk| bytes.extend_from_slice(chunk),
    )?;
    let record: ReplaceBackupRecord =
        serde_json::from_slice(&bytes).map_err(|error| corrupt(error.to_string()))?;
    validate_record(&record, run_id)?;
    Ok((record, (Identity::of(&metadata), checksum)))
}

struct ManifestWriter<'a> {
    file: &'a mut cap_std::fs::File,
    digest: Sha256,
    size: u64,
}
impl Write for ManifestWriter<'_> {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        if bytes.len() as u64 > MAX_MANIFEST_BYTES.saturating_sub(self.size) {
            return Err(std::io::Error::other("backup manifest too large"));
        }
        let count = self.file.write(bytes)?;
        self.digest.update(&bytes[..count]);
        self.size += count as u64;
        Ok(count)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.file.flush()
    }
}
