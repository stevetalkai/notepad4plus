use super::index_matching::{folded_query, FoldedText};
use super::index_models::{FindRequest, FindResult, IndexEntry, QUERY_PAGE_SIZE};
use crate::files::FileError;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    path::{Path, PathBuf},
};

struct File {
    entry: IndexEntry,
    folded_path: FoldedText,
}

pub struct Catalog {
    root: PathBuf,
    files: BTreeMap<PathBuf, File>,
    ids: HashMap<String, PathBuf>,
    pub revision: u64,
    pub truncated: bool,
    pub limit: usize,
}

impl Catalog {
    pub fn new(root: &Path, limit: usize) -> Self {
        Self {
            root: root.into(),
            files: BTreeMap::new(),
            ids: HashMap::new(),
            revision: 0,
            truncated: false,
            limit,
        }
    }

    fn file(&self, relative: &Path) -> File {
        let path = self.root.join(relative).to_string_lossy().into_owned();
        File {
            folded_path: FoldedText::new(&path),
            entry: IndexEntry {
                id: uuid::Uuid::new_v4().to_string(),
                name: relative
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                path,
                relative_path: relative.to_string_lossy().into_owned(),
            },
        }
    }

    pub fn rebuild(&mut self, mut paths: Vec<PathBuf>) -> bool {
        let before: BTreeSet<_> = self.files.keys().cloned().collect();
        self.truncated = paths.len() > self.limit;
        paths.truncate(self.limit);
        let mut previous = std::mem::take(&mut self.files);
        let mut replacement = BTreeMap::new();
        for path in paths {
            let file = previous.remove(&path).unwrap_or_else(|| self.file(&path));
            replacement.insert(path, file);
        }
        let changed = before.len() != replacement.len()
            || replacement.keys().any(|path| !before.contains(path));
        self.files = replacement;
        self.reindex(changed);
        changed
    }

    pub fn apply(&mut self, changes: Vec<(PathBuf, Vec<PathBuf>)>) -> bool {
        let before: BTreeSet<_> = self.files.keys().cloned().collect();
        let mut retained_ids = BTreeMap::new();
        // Free every disappeared path before inserting appearances at the resident cap.
        for (base, _) in &changes {
            let old: Vec<_> = self
                .files
                .keys()
                .filter(|path| path.starts_with(base))
                .cloned()
                .collect();
            for path in old {
                if let Some(file) = self.files.remove(&path) {
                    retained_ids.insert(path, file);
                }
            }
        }
        for (_, files) in changes {
            for path in files {
                if self.files.contains_key(&path) {
                    continue;
                }
                if self.files.len() >= self.limit {
                    self.truncated = true;
                    break;
                }
                let file = retained_ids
                    .remove(&path)
                    .unwrap_or_else(|| self.file(&path));
                self.files.insert(path, file);
            }
        }
        let changed = before.len() != self.files.len()
            || self.files.keys().any(|path| !before.contains(path));
        self.reindex(changed);
        changed
    }

    fn reindex(&mut self, changed: bool) {
        if changed {
            self.revision = self.revision.wrapping_add(1);
        }
        self.ids = self
            .files
            .iter()
            .map(|(path, file)| (file.entry.id.clone(), path.clone()))
            .collect();
    }

    pub fn len(&self) -> usize {
        self.files.len()
    }

    pub fn path(&self, id: &str) -> Result<PathBuf, FileError> {
        self.ids.get(id).cloned().ok_or_else(|| {
            FileError::new(
                "workspaceFileMissing",
                "indexed file is no longer registered",
            )
        })
    }

    pub fn extensions(&self) -> Vec<String> {
        self.files
            .keys()
            .filter_map(|path| path.extension())
            .map(|ext| ext.to_string_lossy().to_lowercase())
            .filter(|ext| !ext.is_empty())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    }

    pub fn find(&self, request: &FindRequest) -> Result<FindResult, FileError> {
        if (request.offset > 0 && request.revision.is_none())
            || request
                .revision
                .is_some_and(|revision| revision != self.revision)
        {
            return Err(FileError::new(
                "workspaceIndexChanged",
                "index membership changed; search again",
            ));
        }
        let query = folded_query(request.query.trim());
        let mut entries = Vec::new();
        let mut total = 0;
        for file in self
            .files
            .values()
            .filter(|file| file.folded_path.contains(&query))
        {
            if total >= request.offset && entries.len() < QUERY_PAGE_SIZE {
                entries.push(file.entry.clone());
            }
            total += 1;
        }
        Ok(FindResult {
            workspace_id: request.workspace_id.clone(),
            revision: self.revision,
            entries,
            total,
            offset: request.offset,
            has_more: total.saturating_sub(request.offset) > QUERY_PAGE_SIZE,
            is_truncated: self.truncated,
        })
    }
}
