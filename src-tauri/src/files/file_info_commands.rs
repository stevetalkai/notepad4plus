use super::{commands::check_window, FileError, FileRecord, FileSessions};
use md5::Md5;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, Metadata, OpenOptions},
    io::Read,
    path::Path,
    sync::Arc,
    time::SystemTime,
};
use tauri::{State, WebviewWindow};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    pub id: String,
    pub disk_version: String,
    pub file_size_bytes: u64,
    pub md5: String,
    pub sha256: String,
}

#[derive(Debug, PartialEq)]
struct FileStamp {
    size: u64,
    modified: SystemTime,
    created: Option<SystemTime>,
    #[cfg(unix)]
    device: u64,
    #[cfg(unix)]
    inode: u64,
}

impl FileStamp {
    fn read(metadata: &Metadata, path: &Path) -> Result<Self, FileError> {
        if !metadata.is_file() {
            return Err(FileError::new("notFile", path.to_string_lossy()));
        }
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;
        Ok(Self {
            size: metadata.len(),
            modified: metadata.modified()?,
            created: metadata.created().ok(),
            #[cfg(unix)]
            device: metadata.dev(),
            #[cfg(unix)]
            inode: metadata.ino(),
        })
    }
}

#[derive(PartialEq)]
struct DiskHashes {
    stamp: FileStamp,
    md5: String,
    sha256: String,
}

fn changed(path: &Path) -> FileError {
    FileError::new("externalChange", path.to_string_lossy())
}

fn hash_disk(path: &Path) -> Result<DiskHashes, FileError> {
    let before = FileStamp::read(&fs::metadata(path)?, path)?;
    let mut options = OpenOptions::new();
    options.read(true);
    // A registered ordinary file can be replaced by a FIFO before open().
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK);
    }
    let file = options.open(path)?;
    if FileStamp::read(&file.metadata()?, path)? != before {
        return Err(changed(path));
    }
    let mut md5 = Md5::new();
    let mut sha256 = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    let mut size = 0u64;
    // Hash the whole initially observed file, including files that grew after
    // being opened by the editor. One extra byte detects concurrent growth
    // without following a continuously growing file indefinitely.
    let mut reader = (&file).take(before.size.saturating_add(1));
    loop {
        let count = reader.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        size += count as u64;
        md5.update(&buffer[..count]);
        sha256.update(&buffer[..count]);
    }
    if size != before.size
        || FileStamp::read(&file.metadata()?, path)? != before
        || FileStamp::read(&fs::metadata(path)?, path)? != before
    {
        return Err(changed(path));
    }
    Ok(DiskHashes {
        stamp: before,
        md5: format!("{:x}", md5.finalize()),
        sha256: format!("{:x}", sha256.finalize()),
    })
}

fn registered_record(state: &FileSessions, id: &str) -> Result<FileRecord, FileError> {
    state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?
        .get(id)
        .cloned()
        .ok_or_else(|| FileError::new("missingDocument", id))
}

fn read_file_info_with_hook(
    state: &FileSessions,
    id: &str,
    between_reads: impl FnOnce(),
) -> Result<FileInfo, FileError> {
    let record = registered_record(state, id)?;
    let first = hash_disk(&record.path)?;
    between_reads();
    // Metadata alone can miss changes on filesystems with coarse timestamps.
    // A second streaming read must produce the same complete bytes.
    if hash_disk(&record.path)? != first {
        return Err(changed(&record.path));
    }
    let current = registered_record(state, id)?;
    if current.path != record.path
        || current.version != record.version
        || current.encoding != record.encoding
        || current.bom != record.bom
        || !Arc::ptr_eq(&current.saved_text, &record.saved_text)
    {
        return Err(FileError::new("documentChanged", id));
    }
    Ok(FileInfo {
        id: id.into(),
        disk_version: first.sha256.clone(),
        file_size_bytes: first.stamp.size,
        md5: first.md5,
        sha256: first.sha256,
    })
}

#[tauri::command(async)]
pub fn get_file_info(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    id: String,
) -> Result<FileInfo, FileError> {
    check_window(&window)?;
    read_file_info_with_hook(&state, &id, || {})
}

#[cfg(test)]
#[path = "file_info_tests.rs"]
mod tests;
