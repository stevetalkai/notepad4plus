use crate::files::FileError;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};

const MAX_RECENT: usize = 5;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct StoredRecord {
    pub id: String,
    pub path: PathBuf,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct StoredRecords {
    version: u32,
    last: Option<StoredRecord>,
    recent: Vec<StoredRecord>,
    favorites: Vec<StoredRecord>,
}

#[derive(Debug, Serialize)]
pub struct WorkspaceRecord {
    pub id: String,
    pub name: String,
    pub path: String,
}

impl From<&StoredRecord> for WorkspaceRecord {
    fn from(record: &StoredRecord) -> Self {
        Self {
            id: record.id.clone(),
            name: record
                .path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| record.path.to_string_lossy().into_owned()),
            path: record.path.to_string_lossy().into_owned(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct RecordsResult {
    pub recent: Vec<WorkspaceRecord>,
    pub favorites: Vec<WorkspaceRecord>,
    pub warning: Option<FileError>,
}

pub(super) struct RecordStore {
    path: Option<PathBuf>,
    contents: StoredRecords,
    expected_disk_version: Option<String>,
    writable: bool,
    pub warning: Option<FileError>,
}

impl Default for RecordStore {
    fn default() -> Self {
        Self {
            path: None,
            contents: StoredRecords {
                version: 1,
                ..Default::default()
            },
            expected_disk_version: None,
            writable: true,
            warning: None,
        }
    }
}

pub(super) fn disk_bytes(path: &Path) -> Result<Option<Vec<u8>>, FileError> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let ordinary = |metadata: &fs::Metadata| {
        let regular = metadata.is_file() && !metadata.is_symlink();
        #[cfg(windows)]
        let regular = {
            use std::os::windows::fs::MetadataExt;
            regular && metadata.file_attributes() & 0x400 == 0
        };
        regular
    };
    if !ordinary(&metadata) {
        return Err(FileError::new(
            "workspaceRecordsRead",
            "ordinary configuration file required",
        ));
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
    }
    let mut file = options.open(path)?;
    let before = file.metadata()?;
    if !ordinary(&before) {
        return Err(FileError::new(
            "workspaceRecordsRead",
            "ordinary configuration file required",
        ));
    }
    let mut bytes = Vec::new();
    (&mut file)
        .take(before.len().saturating_add(1))
        .read_to_end(&mut bytes)?;
    let after = file.metadata()?;
    let current = fs::symlink_metadata(path)?;
    if !ordinary(&current)
        || !same_metadata(&before, &after)
        || !same_metadata(&after, &current)
        || bytes.len() as u64 != after.len()
    {
        return Err(FileError::new(
            "workspaceRecordsRead",
            "configuration changed during reading",
        ));
    }
    Ok(Some(bytes))
}

fn same_metadata(left: &fs::Metadata, right: &fs::Metadata) -> bool {
    let same = left.len() == right.len() && left.modified().ok() == right.modified().ok();
    #[cfg(unix)]
    let same = {
        use std::os::unix::fs::MetadataExt;
        same && left.dev() == right.dev()
            && left.ino() == right.ino()
            && left.ctime() == right.ctime()
            && left.ctime_nsec() == right.ctime_nsec()
    };
    same
}

pub(super) fn disk_version(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

impl RecordStore {
    pub fn load(path: PathBuf) -> Self {
        let mut store = Self {
            path: Some(path.clone()),
            ..Default::default()
        };
        let loaded = (|| -> Result<Option<StoredRecords>, FileError> {
            let Some(bytes) = disk_bytes(&path)? else {
                return Ok(None);
            };
            store.expected_disk_version = Some(disk_version(&bytes));
            let mut contents: StoredRecords = serde_json::from_slice(&bytes)
                .map_err(|error| FileError::new("workspaceRecordsRead", error.to_string()))?;
            Self::normalize(&mut contents)?;
            Ok(Some(contents))
        })();
        match loaded {
            Ok(Some(contents)) => store.contents = contents,
            Ok(None) => {}
            Err(error) => {
                store.writable = false;
                store.warning = Some(FileError::new("workspaceRecordsRead", error.detail));
            }
        }
        store
    }

    fn normalize(contents: &mut StoredRecords) -> Result<(), FileError> {
        if contents.version != 1 {
            return Err(FileError::new(
                "workspaceRecordsRead",
                "unsupported record version",
            ));
        }
        let mut ids = HashMap::new();
        let mut paths = HashMap::new();
        for record in contents
            .last
            .iter_mut()
            .chain(&mut contents.recent)
            .chain(&mut contents.favorites)
        {
            if uuid::Uuid::parse_str(&record.id).is_err()
                || !record.path.is_absolute()
                || record
                    .path
                    .components()
                    .any(|part| matches!(part, Component::ParentDir | Component::CurDir))
            {
                return Err(FileError::new(
                    "workspaceRecordsRead",
                    "invalid stored identity or path",
                ));
            }
            if ids
                .insert(record.id.clone(), record.path.clone())
                .is_some_and(|path| path != record.path)
            {
                return Err(FileError::new(
                    "workspaceRecordsRead",
                    "one identity refers to multiple paths",
                ));
            }
            let id = paths
                .entry(record.path.clone())
                .or_insert_with(|| record.id.clone());
            record.id = id.clone();
        }
        let mut recent = HashSet::new();
        contents
            .recent
            .retain(|record| recent.insert(record.path.clone()));
        contents.recent.truncate(MAX_RECENT);
        let mut favorites = HashSet::new();
        contents
            .favorites
            .retain(|record| favorites.insert(record.path.clone()));
        Ok(())
    }

    pub fn snapshot(&self) -> RecordsResult {
        RecordsResult {
            recent: self
                .contents
                .recent
                .iter()
                .map(WorkspaceRecord::from)
                .collect(),
            favorites: self
                .contents
                .favorites
                .iter()
                .map(WorkspaceRecord::from)
                .collect(),
            warning: self.warning.clone(),
        }
    }

    pub fn last(&self) -> Option<StoredRecord> {
        self.contents.last.clone()
    }

    pub fn path_for_id(&self, id: &str) -> Option<PathBuf> {
        self.contents
            .last
            .iter()
            .chain(&self.contents.recent)
            .chain(&self.contents.favorites)
            .find(|record| record.id == id)
            .map(|record| record.path.clone())
    }

    fn record_for_path(&self, path: &Path) -> StoredRecord {
        self.contents
            .last
            .iter()
            .chain(&self.contents.recent)
            .chain(&self.contents.favorites)
            .find(|record| record.path == path)
            .cloned()
            .unwrap_or_else(|| StoredRecord {
                id: uuid::Uuid::new_v4().to_string(),
                path: path.into(),
            })
    }

    pub fn remember(&mut self, path: &Path) -> String {
        let record = self.record_for_path(path);
        self.contents
            .recent
            .retain(|previous| previous.path != record.path);
        self.contents.recent.insert(0, record.clone());
        self.contents.recent.truncate(MAX_RECENT);
        self.contents.last = Some(record.clone());
        self.persist();
        record.id
    }

    pub fn clear_last(&mut self) {
        self.contents.last = None;
        self.persist();
    }

    pub fn clear_recent(&mut self) {
        self.contents.recent.clear();
        self.persist();
    }

    pub fn toggle_favorite(&mut self, path: &Path) {
        if self
            .contents
            .favorites
            .iter()
            .any(|record| record.path == path)
        {
            self.contents.favorites.retain(|record| record.path != path);
        } else {
            self.contents
                .favorites
                .insert(0, self.record_for_path(path));
        }
        self.persist();
    }

    fn verify_disk(&self, path: &Path) -> Result<(), FileError> {
        if disk_bytes(path)?.as_deref().map(disk_version) != self.expected_disk_version {
            return Err(FileError::new(
                "workspaceRecordsWrite",
                "configuration changed; original retained",
            ));
        }
        Ok(())
    }

    fn persist(&mut self) {
        let Some(path) = self.path.clone() else {
            return;
        };
        if !self.writable {
            return;
        }
        let saved = (|| -> Result<Vec<u8>, FileError> {
            self.verify_disk(&path)?;
            let bytes = serde_json::to_vec(&self.contents)
                .map_err(|error| FileError::new("workspaceRecordsWrite", error.to_string()))?;
            let parent = path.parent().ok_or_else(|| {
                FileError::new("workspaceRecordsWrite", "missing configuration directory")
            })?;
            fs::create_dir_all(parent)?;
            let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
            temporary.write_all(&bytes)?;
            temporary.flush()?;
            temporary.as_file().sync_all()?;
            self.verify_disk(&path)?;
            temporary
                .persist(&path)
                .map_err(|error| FileError::from(error.error))?;
            Ok(bytes)
        })();
        match saved {
            Ok(bytes) => {
                self.expected_disk_version = Some(disk_version(&bytes));
                self.warning = None;
            }
            Err(error) => {
                self.warning = Some(FileError::new("workspaceRecordsWrite", error.detail))
            }
        }
    }
}
