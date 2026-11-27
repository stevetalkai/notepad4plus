// ImportBackups/<id>/manifest.json under the runtime app data directory.
// The renderer records each changed category's previous and imported values
// before anything is applied; undo restores a category only while its current
// value still equals the imported one. Written atomically, never into the
// macOS source folder.
use crate::files::FileError;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    io::{Read, Write},
    path::PathBuf,
    sync::Mutex,
};

const MANIFEST: &str = "manifest.json";
const MAX_MANIFEST_BYTES: u64 = 192 * 1024 * 1024;
const KEEP: usize = 10;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredBackup {
    pub version: u8,
    pub id: String,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undone_at: Option<String>,
    pub record: Value,
}

pub struct ImportBackups {
    root: PathBuf,
    lock: Mutex<()>,
}

impl ImportBackups {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            lock: Mutex::new(()),
        }
    }

    pub fn write(&self, record: Value, now: DateTime<Utc>) -> Result<String, FileError> {
        if !record.is_object() {
            return Err(invalid("backup record object required"));
        }
        let _guard = self.lock.lock().map_err(|_| unavailable())?;
        let id = format!(
            "{}-{}",
            now.format("%Y%m%d-%H%M%S"),
            &uuid::Uuid::new_v4().simple().to_string()[..4]
        );
        let backup = StoredBackup {
            version: 1,
            id: id.clone(),
            created_at: now.to_rfc3339(),
            undone_at: None,
            record,
        };
        let folder = self.root.join(&id);
        fs::create_dir_all(&folder).map_err(FileError::from)?;
        if let Err(error) = write_manifest(&folder, &backup) {
            let _ = fs::remove_dir_all(&folder);
            return Err(error);
        }
        self.prune(&id);
        Ok(id)
    }

    /// The most recent import, unless it was already undone.
    pub fn latest(&self) -> Result<Option<StoredBackup>, FileError> {
        let _guard = self.lock.lock().map_err(|_| unavailable())?;
        let Some(id) = self.ids()?.pop() else {
            return Ok(None);
        };
        let backup = read_manifest(&self.root.join(&id))?;
        Ok(backup.undone_at.is_none().then_some(backup))
    }

    pub fn mark_undone(&self, id: &str, now: DateTime<Utc>) -> Result<(), FileError> {
        if !valid_id(id) {
            return Err(invalid("backup id"));
        }
        let _guard = self.lock.lock().map_err(|_| unavailable())?;
        let folder = self.root.join(id);
        let mut backup = read_manifest(&folder)?;
        if backup.id != id {
            return Err(invalid("backup id mismatch"));
        }
        backup.undone_at = Some(now.to_rfc3339());
        write_manifest(&folder, &backup)
    }

    fn ids(&self) -> Result<Vec<String>, FileError> {
        let entries = match fs::read_dir(&self.root) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(FileError::from(error)),
        };
        let mut ids: Vec<String> = entries
            .filter_map(Result::ok)
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
            .filter_map(|entry| entry.file_name().into_string().ok())
            .filter(|name| valid_id(name))
            .collect();
        ids.sort();
        Ok(ids)
    }

    fn prune(&self, current: &str) {
        let Ok(ids) = self.ids() else { return };
        let excess = ids.len().saturating_sub(KEEP);
        for id in ids.into_iter().take(excess).filter(|id| id != current) {
            let _ = fs::remove_dir_all(self.root.join(id));
        }
    }
}

/// `YYYYMMDD-HHMMSS-xxxx`: digits and lowercase hex only, so never a path.
pub fn valid_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    bytes.len() == 20
        && bytes[8] == b'-'
        && bytes[15] == b'-'
        && bytes[..8].iter().all(u8::is_ascii_digit)
        && bytes[9..15].iter().all(u8::is_ascii_digit)
        && bytes[16..]
            .iter()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(byte))
}

fn write_manifest(folder: &std::path::Path, backup: &StoredBackup) -> Result<(), FileError> {
    let bytes = serde_json::to_vec_pretty(backup).map_err(|error| invalid(error.to_string()))?;
    if bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return Err(invalid("backup exceeds limit"));
    }
    let mut temporary = tempfile::NamedTempFile::new_in(folder).map_err(FileError::from)?;
    temporary.write_all(&bytes).map_err(FileError::from)?;
    temporary.flush().map_err(FileError::from)?;
    temporary.as_file().sync_all().map_err(FileError::from)?;
    temporary
        .persist(folder.join(MANIFEST))
        .map_err(|error| FileError::from(error.error))?;
    Ok(())
}

fn read_manifest(folder: &std::path::Path) -> Result<StoredBackup, FileError> {
    let path = folder.join(MANIFEST);
    let metadata = fs::symlink_metadata(&path).map_err(FileError::from)?;
    if !metadata.is_file() || metadata.len() > MAX_MANIFEST_BYTES {
        return Err(invalid("backup manifest"));
    }
    let mut bytes = Vec::new();
    fs::File::open(&path)
        .map_err(FileError::from)?
        .take(MAX_MANIFEST_BYTES)
        .read_to_end(&mut bytes)
        .map_err(FileError::from)?;
    let backup: StoredBackup =
        serde_json::from_slice(&bytes).map_err(|error| invalid(error.to_string()))?;
    if backup.version != 1 {
        return Err(invalid("unsupported backup version"));
    }
    Ok(backup)
}

fn invalid(detail: impl Into<String>) -> FileError {
    FileError::new("macImportBackupInvalid", detail)
}

fn unavailable() -> FileError {
    FileError::new("macImportBackupInvalid", "backup state unavailable")
}
