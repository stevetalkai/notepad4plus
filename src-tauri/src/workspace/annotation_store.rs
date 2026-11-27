use super::{
    annotation_models::{
        normalized, AnnotationLine, AnnotationWarning, BookmarkLine, StoredMarker,
    },
    records::{disk_bytes, disk_version},
};
use crate::files::FileError;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
};

type RootFiles<T> = BTreeMap<PathBuf, BTreeMap<PathBuf, Vec<T>>>;

struct DataFile<T> {
    path: Option<PathBuf>,
    field: &'static str,
    kind: &'static str,
    roots: RootFiles<T>,
    expected: Option<String>,
    saved_memory_version: Option<String>,
    pending_save: bool,
    writable: bool,
    warning: Option<FileError>,
}

fn valid_path(path: &Path) -> bool {
    path.is_absolute()
        && !path
            .components()
            .any(|part| matches!(part, Component::CurDir | Component::ParentDir))
}

impl<T: AnnotationLine> DataFile<T> {
    fn new(path: Option<PathBuf>, field: &'static str, kind: &'static str) -> Self {
        let mut file = Self {
            path,
            field,
            kind,
            roots: BTreeMap::new(),
            expected: None,
            saved_memory_version: None,
            pending_save: false,
            writable: true,
            warning: None,
        };
        if let Some(path) = &file.path {
            let loaded = (|| -> Result<RootFiles<T>, FileError> {
                let Some(bytes) = disk_bytes(path)? else {
                    return Ok(BTreeMap::new());
                };
                file.expected = Some(disk_version(&bytes));
                let value: serde_json::Value = serde_json::from_slice(&bytes).map_err(|error| {
                    FileError::new("workspaceAnnotationsRead", error.to_string())
                })?;
                let object = value
                    .as_object()
                    .filter(|value| value.len() == 1)
                    .ok_or_else(|| {
                        FileError::new("workspaceAnnotationsRead", "annotation object required")
                    })?;
                let roots = object
                    .get(field)
                    .and_then(serde_json::Value::as_object)
                    .ok_or_else(|| {
                        FileError::new("workspaceAnnotationsRead", "annotation root map required")
                    })?;
                let mut result = BTreeMap::new();
                for (root, files) in roots {
                    let root = PathBuf::from(root);
                    if !valid_path(&root) {
                        return Err(FileError::new(
                            "workspaceAnnotationsRead",
                            "invalid root path",
                        ));
                    }
                    let files = files.as_object().ok_or_else(|| {
                        FileError::new("workspaceAnnotationsRead", "annotation file map required")
                    })?;
                    let mut stored_files = BTreeMap::new();
                    for (path, records) in files {
                        let path = PathBuf::from(path);
                        if !valid_path(&path) {
                            return Err(FileError::new(
                                "workspaceAnnotationsRead",
                                "invalid file path",
                            ));
                        }
                        let records = records.as_array().ok_or_else(|| {
                            FileError::new(
                                "workspaceAnnotationsRead",
                                "annotation records required",
                            )
                        })?;
                        let records = records
                            .iter()
                            .cloned()
                            .map(T::decode)
                            .collect::<Result<Vec<_>, _>>()?;
                        let records = normalized(records);
                        if !records.is_empty() {
                            stored_files.insert(path, records);
                        }
                    }
                    if !stored_files.is_empty() {
                        result.insert(root, stored_files);
                    }
                }
                Ok(result)
            })();
            match loaded {
                Ok(roots) => file.roots = roots,
                Err(error) => {
                    file.writable = false;
                    file.warning = Some(FileError::new("workspaceAnnotationsRead", error.detail));
                }
            }
        }
        file.saved_memory_version = file.memory_version();
        file
    }

    fn memory_version(&self) -> Option<String> {
        // BTreeMap preserves ordering; compare normalized records rather than legacy JSON bytes.
        serde_json::to_vec(&self.roots)
            .ok()
            .as_deref()
            .map(disk_version)
    }

    fn update_pending_save(&mut self) {
        self.pending_save = match self.memory_version() {
            Some(version) => self.saved_memory_version.as_ref() != Some(&version),
            // A new non-UTF8 path cannot be serialized, but its records still need saving.
            None => true,
        };
    }

    fn get(&self, root: &Path, path: &Path) -> Vec<T> {
        self.roots
            .get(root)
            .and_then(|files| files.get(path))
            .cloned()
            .unwrap_or_default()
    }

    fn set(&mut self, root: &Path, path: &Path, records: Vec<T>) {
        let records = normalized(records);
        let files = self.roots.entry(root.into()).or_default();
        if records.is_empty() {
            files.remove(path);
        } else {
            files.insert(path.into(), records);
        }
        if files.is_empty() {
            self.roots.remove(root);
        }
        self.update_pending_save();
    }

    fn persist(&mut self) {
        let Some(path) = &self.path else {
            return;
        };
        if !self.writable {
            return;
        }
        let saved = (|| -> Result<Vec<u8>, FileError> {
            let verify = || -> Result<(), FileError> {
                if disk_bytes(path)?.as_deref().map(disk_version) != self.expected {
                    return Err(FileError::new(
                        "workspaceAnnotationsWrite",
                        "annotation file changed; original retained",
                    ));
                }
                Ok(())
            };
            verify()?;
            let mut object = serde_json::Map::new();
            object.insert(
                self.field.into(),
                serde_json::to_value(&self.roots).map_err(|error| {
                    FileError::new("workspaceAnnotationsWrite", error.to_string())
                })?,
            );
            let bytes = serde_json::to_vec(&object)
                .map_err(|error| FileError::new("workspaceAnnotationsWrite", error.to_string()))?;
            let parent = path.parent().ok_or_else(|| {
                FileError::new(
                    "workspaceAnnotationsWrite",
                    "missing annotation data directory",
                )
            })?;
            fs::create_dir_all(parent)?;
            let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
            temporary.write_all(&bytes)?;
            temporary.flush()?;
            temporary.as_file().sync_all()?;
            verify()?;
            temporary
                .persist(path)
                .map_err(|error| FileError::from(error.error))?;
            Ok(bytes)
        })();
        match saved {
            Ok(bytes) => {
                self.expected = Some(disk_version(&bytes));
                self.saved_memory_version = self.memory_version();
                self.pending_save = false;
                self.warning = None;
            }
            Err(error) => {
                self.warning = Some(FileError::new("workspaceAnnotationsWrite", error.detail))
            }
        }
    }

    fn warning(&self) -> Option<AnnotationWarning> {
        self.warning.as_ref().map(|warning| AnnotationWarning {
            kind: self.kind,
            code: warning.code,
            detail: warning.detail.clone(),
            pending_save: self.pending_save,
        })
    }
}

pub(super) struct AnnotationStore {
    bookmarks: DataFile<BookmarkLine>,
    markers: DataFile<StoredMarker>,
    pub revision: u64,
}

impl Default for AnnotationStore {
    fn default() -> Self {
        Self::load(None)
    }
}

impl AnnotationStore {
    pub fn load(directory: Option<&Path>) -> Self {
        Self {
            bookmarks: DataFile::new(
                directory.map(|path| path.join("workspace_bookmarks.json")),
                "workspaceBookmarks",
                "bookmarks",
            ),
            markers: DataFile::new(
                directory.map(|path| path.join("workspace_line_markers.json")),
                "workspaceMarkers",
                "markers",
            ),
            revision: 0,
        }
    }

    pub fn paths(&self, root: &Path) -> BTreeSet<PathBuf> {
        self.bookmarks
            .roots
            .get(root)
            .into_iter()
            .flat_map(|files| files.keys())
            .chain(
                self.markers
                    .roots
                    .get(root)
                    .into_iter()
                    .flat_map(|files| files.keys()),
            )
            .cloned()
            .collect()
    }

    pub fn get(&self, root: &Path, path: &Path) -> (Vec<BookmarkLine>, Vec<StoredMarker>) {
        (self.bookmarks.get(root, path), self.markers.get(root, path))
    }

    pub fn write(
        &mut self,
        root: &Path,
        source: Option<&Path>,
        destination: Option<&Path>,
        bookmarks: Vec<BookmarkLine>,
        markers: Vec<StoredMarker>,
    ) {
        if let Some(source) = source {
            self.bookmarks.set(root, source, vec![]);
            self.markers.set(root, source, vec![]);
        }
        if let Some(destination) = destination {
            self.bookmarks.set(root, destination, bookmarks);
            self.markers.set(root, destination, markers);
        }
        self.revision = self.revision.wrapping_add(1);
        self.bookmarks.persist();
        self.markers.persist();
    }

    pub fn clear_bookmarks(&mut self, root: &Path) {
        self.bookmarks.roots.remove(root);
        self.bookmarks.update_pending_save();
        self.revision = self.revision.wrapping_add(1);
        self.bookmarks.persist();
    }

    pub fn retry_persistence(&mut self) {
        if self
            .bookmarks
            .warning
            .as_ref()
            .is_some_and(|warning| warning.code == "workspaceAnnotationsWrite")
        {
            self.bookmarks.persist();
        }
        if self
            .markers
            .warning
            .as_ref()
            .is_some_and(|warning| warning.code == "workspaceAnnotationsWrite")
        {
            self.markers.persist();
        }
    }

    pub fn warnings(&self) -> Vec<AnnotationWarning> {
        self.bookmarks
            .warning()
            .into_iter()
            .chain(self.markers.warning())
            .collect()
    }
}
