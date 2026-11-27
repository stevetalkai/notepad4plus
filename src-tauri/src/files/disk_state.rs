use super::{storage, FileError, FileRecord, FileSessions, MAX_OPEN_DOCUMENTS};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::SystemTime,
};

#[derive(Clone, PartialEq, Eq)]
struct FileStamp {
    length: u64,
    modified: Option<SystemTime>,
    read_only: bool,
    #[cfg(unix)]
    identity: (u64, u64, i64, i64),
}

impl FileStamp {
    fn read(path: &Path) -> Result<Self, std::io::Error> {
        let metadata = fs::metadata(path)?;
        if !metadata.is_file() {
            return Err(std::io::Error::other("path is not an ordinary file"));
        }
        Ok(Self {
            length: metadata.len(),
            modified: metadata.modified().ok(),
            read_only: metadata.permissions().readonly(),
            #[cfg(unix)]
            identity: {
                use std::os::unix::fs::MetadataExt;
                (
                    metadata.dev(),
                    metadata.ino(),
                    metadata.ctime(),
                    metadata.ctime_nsec(),
                )
            },
        })
    }
}

struct Observation {
    path: PathBuf,
    stamp: Option<FileStamp>,
    version: Option<String>,
    kind: &'static str,
    detail: Option<String>,
}

pub(super) struct PendingDiskRead {
    pub ticket: String,
    pub previous: FileRecord,
    pub loaded: FileRecord,
}

#[derive(Default)]
pub struct DiskCache {
    observations: HashMap<String, Observation>,
    pub(super) previews: HashMap<String, PendingDiskRead>,
    #[cfg(test)]
    pub(super) reads: usize,
}

#[derive(Default)]
pub struct DiskState(pub Mutex<DiskCache>);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InspectDocument {
    pub id: String,
    pub version: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskStatus {
    pub id: String,
    pub kind: &'static str,
    pub version: Option<String>,
    pub read_only: bool,
    pub detail: Option<String>,
}

impl DiskCache {
    pub fn forget(&mut self, id: &str) {
        self.observations.remove(id);
        self.previews.remove(id);
    }

    fn observe(&mut self, id: &str, path: &Path) -> Observation {
        let stamp = match FileStamp::read(path) {
            Ok(stamp) => stamp,
            Err(error) => {
                return Observation {
                    path: path.into(),
                    stamp: None,
                    version: None,
                    kind: if error.kind() == std::io::ErrorKind::NotFound {
                        "missing"
                    } else {
                        "unreadable"
                    },
                    detail: Some(error.to_string()),
                }
            }
        };
        if let Some(previous) = self
            .observations
            .get(id)
            .filter(|previous| previous.path == path && previous.stamp.as_ref() == Some(&stamp))
        {
            return Observation {
                path: previous.path.clone(),
                stamp: previous.stamp.clone(),
                version: previous.version.clone(),
                kind: previous.kind,
                detail: previous.detail.clone(),
            };
        }
        #[cfg(test)]
        {
            self.reads += 1;
        }
        let checked = storage::current_version(path).and_then(|version| {
            if FileStamp::read(path)? != stamp {
                return Err(FileError::new("diskChangedAgain", path.to_string_lossy()));
            }
            Ok(version)
        });
        match checked {
            Ok(version) => Observation {
                path: path.into(),
                stamp: Some(stamp),
                version,
                kind: "observed",
                detail: None,
            },
            // Retry a failed observation on the next poll even if metadata stays unchanged.
            Err(error) => Observation {
                path: path.into(),
                stamp: None,
                version: None,
                kind: "unreadable",
                detail: Some(error.detail),
            },
        }
    }
}

pub(super) fn inspect(
    state: &FileSessions,
    disk: &DiskState,
    documents: Vec<InspectDocument>,
) -> Result<Vec<DiskStatus>, FileError> {
    if documents.len() > MAX_OPEN_DOCUMENTS {
        return Err(FileError::new("tabLimit", "disk check"));
    }
    let records = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?
        .clone();
    let mut cache = disk
        .0
        .lock()
        .map_err(|_| FileError::new("state", "disk state unavailable"))?;
    cache.observations.retain(|id, _| records.contains_key(id));
    cache.previews.retain(|id, _| records.contains_key(id));
    let mut seen = HashSet::new();
    let mut statuses = vec![];
    for document in documents {
        let Some(record) = records
            .get(&document.id)
            .filter(|_| seen.insert(document.id.clone()))
        else {
            continue;
        };
        let observed = cache.observe(&document.id, &record.path);
        let kind = if observed.kind == "observed" {
            if observed.version.as_deref() == Some(&document.version) {
                "unchanged"
            } else {
                "changed"
            }
        } else {
            observed.kind
        };
        statuses.push(DiskStatus {
            id: document.id.clone(),
            kind,
            version: observed.version.clone(),
            read_only: observed.stamp.as_ref().is_some_and(|stamp| stamp.read_only),
            detail: observed.detail.clone(),
        });
        cache.observations.insert(document.id, observed);
    }
    Ok(statuses)
}
