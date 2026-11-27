use super::{
    codec,
    snapshot_preferences::{Preferences, SnapshotPreferences},
    storage, FileError, MAX_FILE_BYTES,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

pub struct FileSnapshots(pub Mutex<SnapshotStore>);

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SnapshotInfo {
    pub id: String,
    pub created_at_millis: u64,
    pub encoding: String,
    pub bom: bool,
    pub bytes: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Metadata {
    version: u8,
    checksum: String,
    info: SnapshotInfo,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotContent {
    pub info: SnapshotInfo,
    pub text: String,
}

pub struct SnapshotStore {
    pub root: PathBuf,
    preferences: Preferences,
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn valid_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok_and(|value| value.to_string() == id)
}

fn ordinary_directory(directory: &Path) -> Result<bool, FileError> {
    match fs::symlink_metadata(directory) {
        Ok(metadata) if metadata.file_type().is_dir() => Ok(true),
        Ok(_) => Err(FileError::new(
            "snapshotCorrupt",
            "ordinary history directory required",
        )),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

pub(super) fn write_document_with_history(
    snapshots: &FileSnapshots,
    path: &Path,
    text: &str,
    encoding: &str,
    expected: Option<&str>,
) -> Result<storage::Written, FileError> {
    storage::write_document_with_before_commit(path, text, encoding, expected, |bytes, bom| {
        snapshots
            .0
            .lock()
            .map_err(|_| FileError::new("snapshot", "snapshot state unavailable"))?
            .save(path, bytes, encoding, bom)
            .map(|_| ())
            .map_err(|error| FileError::new("snapshot", error.detail))
    })
}

impl SnapshotStore {
    pub fn load(root: PathBuf, settings: PathBuf) -> Self {
        Self {
            root,
            preferences: Preferences::load(settings),
        }
    }

    fn directory(&self, file: &Path) -> PathBuf {
        // Only native canonical paths enter this store; no frontend path is accepted.
        self.root.join(digest(file.as_os_str().as_encoded_bytes()))
    }

    fn metadata(&self, directory: &Path, id: &str) -> Result<Metadata, FileError> {
        if !valid_id(id) {
            return Err(FileError::new("snapshotId", "invalid snapshot identifier"));
        }
        if !ordinary_directory(directory)? {
            return Err(FileError::new(
                "snapshotMissing",
                "history directory missing",
            ));
        }
        let folder = directory.join(id);
        if !fs::symlink_metadata(&folder)?.file_type().is_dir() {
            return Err(FileError::new(
                "snapshotCorrupt",
                "snapshot directory required",
            ));
        }
        let path = folder.join("metadata.json");
        let info = fs::symlink_metadata(&path)?;
        if !info.file_type().is_file() || info.len() > 4096 {
            return Err(FileError::new(
                "snapshotCorrupt",
                "invalid snapshot metadata",
            ));
        }
        let metadata: Metadata = serde_json::from_slice(&fs::read(path)?)
            .map_err(|error| FileError::new("snapshotCorrupt", error.to_string()))?;
        if metadata.version != 1
            || metadata.info.id != id
            || metadata.info.bytes > MAX_FILE_BYTES
            || !codec::supported_encoding(&metadata.info.encoding)
            || metadata.checksum.len() != 64
        {
            return Err(FileError::new(
                "snapshotCorrupt",
                "unsupported or inconsistent snapshot",
            ));
        }
        Ok(metadata)
    }

    fn list_directory(&self, directory: &Path) -> Result<Vec<SnapshotInfo>, FileError> {
        if !ordinary_directory(directory)? {
            return Ok(vec![]);
        }
        let entries = match fs::read_dir(directory) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
            Err(error) => return Err(error.into()),
        };
        let mut items = vec![];
        for entry in entries {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if valid_id(&name) {
                items.push(self.metadata(directory, &name)?.info);
            }
        }
        items.sort_by(|a, b| {
            b.created_at_millis
                .cmp(&a.created_at_millis)
                .then_with(|| b.id.cmp(&a.id))
        });
        Ok(items)
    }

    pub fn list(&self, file: &Path) -> Result<Vec<SnapshotInfo>, FileError> {
        self.list_directory(&self.directory(file))
    }

    pub fn read(&self, file: &Path, id: &str) -> Result<SnapshotContent, FileError> {
        let directory = self.directory(file);
        let metadata = self.metadata(&directory, id)?;
        let content = directory.join(id).join("content.bin");
        if !fs::symlink_metadata(&content)?.file_type().is_file() {
            return Err(FileError::new(
                "snapshotCorrupt",
                "ordinary snapshot content required",
            ));
        }
        let bytes = storage::bounded_read(&content)?;
        if bytes.len() as u64 != metadata.info.bytes || digest(&bytes) != metadata.checksum {
            return Err(FileError::new(
                "snapshotCorrupt",
                "snapshot content changed",
            ));
        }
        let decoded = codec::decode(&bytes, Some(&metadata.info.encoding))?;
        if decoded.bom != metadata.info.bom {
            return Err(FileError::new(
                "snapshotCorrupt",
                "snapshot encoding marker changed",
            ));
        }
        Ok(SnapshotContent {
            info: metadata.info,
            text: decoded.text,
        })
    }

    pub fn save(
        &self,
        file: &Path,
        bytes: &[u8],
        encoding: &str,
        bom: bool,
    ) -> Result<SnapshotInfo, FileError> {
        if bytes.len() as u64 > MAX_FILE_BYTES || !codec::supported_encoding(encoding) {
            return Err(FileError::new("snapshot", "invalid snapshot content"));
        }
        let directory = self.directory(file);
        ordinary_directory(&directory)?;
        fs::create_dir_all(&directory)?;
        ordinary_directory(&directory)?;
        let latest = self
            .list_directory(&directory)?
            .first()
            .map_or(0, |item| item.created_at_millis);
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|error| FileError::new("snapshot", error.to_string()))?
            .as_millis() as u64;
        let info = SnapshotInfo {
            id: uuid::Uuid::new_v4().to_string(),
            created_at_millis: now.max(latest.saturating_add(1)),
            encoding: encoding.into(),
            bom,
            bytes: bytes.len() as u64,
        };
        // Both files become visible together when their containing directory is renamed.
        let temporary = tempfile::Builder::new()
            .prefix(".pending-")
            .tempdir_in(&directory)?;
        let mut content = fs::File::create(temporary.path().join("content.bin"))?;
        content.write_all(bytes)?;
        content.sync_all()?;
        drop(content);
        let mut metadata = fs::File::create(temporary.path().join("metadata.json"))?;
        serde_json::to_writer(
            &mut metadata,
            &Metadata {
                version: 1,
                checksum: digest(bytes),
                info: info.clone(),
            },
        )
        .map_err(|error| FileError::new("snapshot", error.to_string()))?;
        metadata.flush()?;
        metadata.sync_all()?;
        drop(metadata);
        fs::rename(temporary.path(), directory.join(&info.id))?;
        self.prune_directory(&directory)?;
        Ok(info)
    }

    pub fn delete(&self, file: &Path, id: &str) -> Result<(), FileError> {
        let directory = self.directory(file);
        self.metadata(&directory, id)?;
        fs::remove_dir_all(directory.join(id))?;
        Ok(())
    }

    fn prune_directory(&self, directory: &Path) -> Result<(), FileError> {
        for item in self
            .list_directory(directory)?
            .into_iter()
            .skip(self.preferences.retention)
        {
            fs::remove_dir_all(directory.join(item.id))?;
        }
        Ok(())
    }

    pub fn preferences(&self) -> SnapshotPreferences {
        self.preferences.get()
    }

    pub fn set_retention(&mut self, retention: usize) -> Result<SnapshotPreferences, FileError> {
        self.preferences.set(retention)?;
        let mut preferences = self.preferences();
        let prune = (|| {
            let entries = match fs::read_dir(&self.root) {
                Ok(entries) => entries,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(error) => return Err(FileError::from(error)),
            };
            for entry in entries {
                let entry = entry?;
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.len() == 64
                    && name.bytes().all(|byte| byte.is_ascii_hexdigit())
                    && entry.file_type()?.is_dir()
                {
                    self.prune_directory(&entry.path())?;
                }
            }
            Ok(())
        })();
        if let Err(error) = prune {
            preferences.warning = Some(error.detail);
        }
        Ok(preferences)
    }
}
