// Fixed main de52d696: pendingExternalOpenURLs deduplicates only pending work;
// ordinary documents precede template packages in each received batch.
use super::arguments;
use crate::files::FileError;
use serde::Serialize;
use std::{
    collections::{HashSet, VecDeque},
    ffi::OsString,
    path::{Path, PathBuf},
    sync::Mutex,
};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Kind {
    ScriptPackage,
    Document,
    /// The only item of a request: opened as the workspace (fixed main
    /// EditorViewModel.swift:5781-5789).
    Directory,
    /// A folder among other items: skipped with a notice (:5791-5804).
    SkippedDirectory,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalFile {
    pub id: String,
    pub(super) kind: Kind,
    pub file_name: String,
}

#[derive(Clone)]
struct Entry {
    view: ExternalFile,
    target: Result<PathBuf, FileError>,
    key: Key,
}

#[derive(Clone, Eq, Hash, PartialEq)]
enum Key {
    Path(PathBuf),
    Invalid(OsString),
}

#[derive(Default)]
struct Queue {
    entries: VecDeque<Entry>,
    pending: HashSet<Key>,
}

#[derive(Default)]
pub struct ExternalOpenFiles(Mutex<Queue>);

impl ExternalOpenFiles {
    pub(super) fn enqueue(
        &self,
        args: impl IntoIterator<Item = OsString>,
        cwd: &Path,
    ) -> Result<bool, FileError> {
        let mut literal = false;
        let mut documents = Vec::new();
        let mut directories = Vec::new();
        let mut packages = Vec::new();
        let mut values = Vec::new();
        for value in args {
            if !literal && value == "--" {
                literal = true;
                continue;
            }
            values.push((value, literal));
        }
        let single = values.len() == 1;
        for (value, literal) in values {
            let target = arguments::file_argument(&value, cwd, literal);
            let directory = target.as_ref().is_ok_and(|path| path.is_dir());
            let kind = if directory {
                if single {
                    Kind::Directory
                } else {
                    Kind::SkippedDirectory
                }
            } else if target
                .as_ref()
                .ok()
                .and_then(|path| path.extension())
                .and_then(|value| value.to_str())
                .is_some_and(|value| {
                    value.eq_ignore_ascii_case("nppscript")
                        || value.eq_ignore_ascii_case("npppipeline")
                })
            {
                Kind::ScriptPackage
            } else {
                Kind::Document
            };
            let (key, file_name) = match &target {
                Ok(path) => (
                    Key::Path(path.clone()),
                    path.file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned(),
                ),
                Err(_) => (
                    Key::Invalid(value.clone()),
                    Path::new(&value)
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned(),
                ),
            };
            let entry = Entry {
                view: ExternalFile {
                    id: uuid::Uuid::new_v4().to_string(),
                    kind,
                    file_name,
                },
                target,
                key,
            };
            match kind {
                Kind::ScriptPackage => packages.push(entry),
                Kind::Directory | Kind::SkippedDirectory => directories.push(entry),
                Kind::Document => documents.push(entry),
            }
        }
        let mut queue = self.0.lock().map_err(|_| unavailable())?;
        let mut changed = false;
        for entry in documents.into_iter().chain(directories).chain(packages) {
            if queue.pending.insert(entry.key.clone()) {
                queue.entries.push_back(entry);
                changed = true;
            }
        }
        Ok(changed)
    }

    pub(crate) fn list(&self) -> Result<Vec<ExternalFile>, FileError> {
        Ok(self
            .0
            .lock()
            .map_err(|_| unavailable())?
            .entries
            .iter()
            .map(|entry| entry.view.clone())
            .collect())
    }

    pub(super) fn path(&self, id: &str, kind: Kind) -> Result<PathBuf, FileError> {
        let queue = self.0.lock().map_err(|_| unavailable())?;
        let entry = queue
            .entries
            .iter()
            .find(|entry| entry.view.id == id)
            .ok_or_else(missing)?;
        if entry.view.kind != kind {
            return Err(arguments::argument());
        }
        entry.target.clone()
    }

    pub(super) fn finish(&self, id: &str) -> Result<(), FileError> {
        let mut queue = self.0.lock().map_err(|_| unavailable())?;
        let index = queue
            .entries
            .iter()
            .position(|entry| entry.view.id == id)
            .ok_or_else(missing)?;
        let entry = queue.entries.remove(index).expect("found queue item");
        queue.pending.remove(&entry.key);
        Ok(())
    }
}

pub(super) fn unavailable() -> FileError {
    FileError::new("externalOpenUnavailable", "external file queue unavailable")
}
pub(super) fn missing() -> FileError {
    FileError::new(
        "externalOpenMissing",
        "external file request no longer available",
    )
}
