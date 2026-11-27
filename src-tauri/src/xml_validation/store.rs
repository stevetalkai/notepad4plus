//! One app-wide last rule plus cumulative explicit directories. Native paths
//! remain private and use resources' lossless platform serialization.
use super::{
    engine::EngineMode,
    resources::{grant_directory, grant_file, DirectoryGrant, FileGrant},
};
use crate::{files::FileError, scripts::library::storage::DataFile};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Record {
    version: u32,
    last_rule: Option<FileGrant>,
    directories: Vec<DirectoryGrant>,
}
#[derive(Clone, Default)]
pub(super) struct Restored {
    pub rule: Option<FileGrant>,
    pub unavailable_rule: Option<FileGrant>,
    pub directories: Vec<DirectoryGrant>,
    pub warning: Option<FileError>,
}
pub(super) struct AccessStore {
    file: Option<DataFile>,
    record: Record,
    warning: Option<FileError>,
}
impl AccessStore {
    pub(super) fn new(path: Option<PathBuf>) -> Self {
        let mut store = Self {
            file: None,
            record: Record {
                version: 1,
                ..Record::default()
            },
            warning: None,
        };
        let loaded = path
            .ok_or_else(|| store_error("store_read_failed"))
            .and_then(|path| {
                let (file, bytes) =
                    DataFile::open(&path).map_err(|_| store_error("store_read_failed"))?;
                if let Some(bytes) = bytes {
                    let record: Record = serde_json::from_slice(&bytes)
                        .map_err(|_| store_error("store_read_failed"))?;
                    if record.version != 1
                        || record
                            .last_rule
                            .as_ref()
                            .is_some_and(|rule| rule_mode(rule).is_none())
                    {
                        return Err(store_error("store_read_failed"));
                    }
                    // Reject malformed native grants even when their targets are gone.
                    for path in record
                        .last_rule
                        .iter()
                        .map(|x| &x.path)
                        .chain(record.directories.iter().map(|x| &x.path))
                    {
                        if !normal_path(path) {
                            return Err(store_error("store_read_failed"));
                        }
                    }
                    if record
                        .last_rule
                        .as_ref()
                        .is_some_and(|x| x.parent_chain.is_empty())
                        || record.directories.iter().any(|x| {
                            x.parent_chain.is_empty() || x.parent_chain.last() != Some(&x.identity)
                        })
                    {
                        return Err(store_error("store_read_failed"));
                    }
                    store.record = record;
                }
                store.file = Some(file);
                Ok(())
            });
        if let Err(error) = loaded {
            store.warning = Some(error);
        }
        store
    }
    pub(super) fn restore(&self) -> Restored {
        let mut restored = Restored {
            warning: self.warning.clone(),
            ..Restored::default()
        };
        if let Some(rule) = &self.record.last_rule {
            if grant_file(&rule.path).is_ok_and(|current| current == *rule) {
                restored.rule = Some(rule.clone());
            } else {
                restored.unavailable_rule = Some(rule.clone());
            }
        }
        restored.directories = self
            .record
            .directories
            .iter()
            .filter(|directory| {
                grant_directory(&directory.path).is_ok_and(|current| current == **directory)
            })
            .map(|directory| (directory.path.clone(), directory.clone()))
            .collect::<std::collections::BTreeMap<_, _>>()
            .into_values()
            .collect();
        restored
    }
    pub(super) fn warning(&self) -> Option<FileError> {
        self.warning.clone()
    }
    pub(super) fn selection(
        &mut self,
        rule: Option<FileGrant>,
        directory: Option<DirectoryGrant>,
    ) -> Result<(), FileError> {
        let mut next = self.record.clone();
        if let Some(rule) = rule {
            next.last_rule = Some(rule);
        }
        if let Some(directory) = directory {
            next.directories.retain(|old| old.path != directory.path);
            next.directories.push(directory);
        }
        self.save(next)
    }
    #[cfg(test)]
    pub(super) fn remember(&mut self, rule: FileGrant) -> Result<(), FileError> {
        let mut next = self.record.clone();
        next.last_rule = Some(rule);
        self.save(next)
    }
    #[cfg(test)]
    pub(super) fn authorize(&mut self, directory: DirectoryGrant) -> Result<(), FileError> {
        let mut next = self.record.clone();
        next.directories.retain(|old| old.path != directory.path);
        next.directories.push(directory);
        self.save(next)
    }
    pub(super) fn clear(&mut self) -> Result<(), FileError> {
        let mut next = self.record.clone();
        next.last_rule = None;
        self.save(next)
    }
    fn save(&mut self, next: Record) -> Result<(), FileError> {
        let result = (|| {
            let file = self
                .file
                .as_mut()
                .ok_or_else(|| store_error("store_read_failed"))?;
            if file.poisoned {
                return Err(store_error("store_changed"));
            }
            let bytes = serde_json::to_vec(&next).map_err(|_| store_error("store_save_failed"))?;
            file.write(&bytes).map_err(|error| {
                store_error(if error.code == "scriptLibraryChanged" {
                    "store_changed"
                } else {
                    "store_save_failed"
                })
            })?;
            Ok(())
        })();
        match result {
            Ok(()) => {
                self.record = next;
                self.warning = None;
                Ok(())
            }
            Err(error) => {
                // Like main finishSelection, explicit selection takes effect
                // in this process even when persistence fails. DataFile retains
                // its original disk version and never overwrites changed bytes.
                self.record = next;
                self.warning = Some(error.clone());
                Err(error)
            }
        }
    }
}
pub(super) fn rule_mode(rule: &FileGrant) -> Option<EngineMode> {
    match rule
        .path
        .extension()?
        .to_str()?
        .to_ascii_lowercase()
        .as_str()
    {
        "xsd" => Some(EngineMode::Xsd),
        "dtd" => Some(EngineMode::Dtd),
        _ => None,
    }
}
fn normal_path(path: &std::path::Path) -> bool {
    path.is_absolute()
        && !path.components().any(|component| {
            matches!(
                component,
                std::path::Component::CurDir | std::path::Component::ParentDir
            )
        })
}
fn store_error(code: &'static str) -> FileError {
    FileError::new(code, "")
}

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;
