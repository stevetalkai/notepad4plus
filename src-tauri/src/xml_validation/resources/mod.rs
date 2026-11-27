//! Explicit native grants only. The XML engine has no default filesystem or
//! network loader; this module never grants a selected file's parent directory.
mod grants;
mod path_serde;
mod paths;
mod reader;
mod resolve;

pub(crate) use grants::{DirectoryGrant, FileGrant, Identity};
// Used by the native check tool now and the system-picker adapter next batch.
#[allow(unused_imports)]
pub(crate) use grants::{grant_directory, grant_file};

use super::engine::{LoadedResource, ResourceFailure, ResourceLoader, ResourceRequest};
use paths::{DirectorySnapshot, FileSnapshot};
use reqwest::Url;
use std::path::{Path, PathBuf};

pub(crate) struct ResourceAccess {
    rule: Option<FileSnapshot>,
    base: Option<DirectorySnapshot>,
    directories: Vec<DirectorySnapshot>,
    document_uri: String,
    document_path: Option<PathBuf>,
    rule_uri: Option<String>,
}

impl ResourceAccess {
    pub(crate) fn prepare(
        rule: Option<FileGrant>,
        base: Option<DirectoryGrant>,
        directories: Vec<DirectoryGrant>,
    ) -> Result<Self, ResourceFailure> {
        let rule = rule.map(grants::prepare_file).transpose()?;
        let base = base.map(grants::prepare_directory).transpose()?;
        let directories: Vec<DirectorySnapshot> = directories
            .into_iter()
            .map(grants::prepare_directory)
            .collect::<Result<_, _>>()?;
        let rule_uri = rule.as_ref().map(|file| file_uri(&file.path)).transpose()?;
        let address_base = rule.as_ref().map(|file| &file.parent).or(base.as_ref());
        let document_path = address_base.map(|directory| {
            directory
                .path
                .join(format!(".notepad-xml-{}.xml", uuid::Uuid::new_v4()))
        });
        let document_uri = document_path
            .as_ref()
            .map(|path| file_uri(path))
            .transpose()?
            .unwrap_or_else(|| "urn:notepad:xml:document".into());
        // Directory grants must also be representable without replacing path bytes.
        for directory in base.iter().chain(directories.iter()) {
            file_uri(&directory.path)?;
        }
        Ok(Self {
            rule,
            base,
            directories,
            document_uri,
            document_path,
            rule_uri,
        })
    }

    /// A selected rule supplies an address base, never directory authority.
    /// Without a rule, a relative DTD uses the explicitly selected base.
    /// Syntax-only callers prepare without a base and cannot inherit old grants.
    pub(crate) fn document_uri(&self) -> String {
        self.document_uri.clone()
    }

    pub(crate) fn rule_uri(&self) -> Option<String> {
        self.rule_uri.clone()
    }

    fn address_base(&self) -> Option<&DirectorySnapshot> {
        self.rule
            .as_ref()
            .map(|rule| &rule.parent)
            .or(self.base.as_ref())
    }

    pub(crate) fn open_resource(&self, url: &str) -> Result<LoadedResource, ResourceFailure> {
        let (path, final_uri) = resolve::resource_path(url, self.address_base())?;
        // The in-memory document is never fetched from the filesystem, even if
        // another process creates a real file with the generated virtual name.
        if self.document_path.as_ref() == Some(&path) {
            return Err(failure(&final_uri, "unauthorized"));
        }
        // A file grant is exact, including its selected identity and snapshot.
        if let Some(rule) = self.rule.as_ref().filter(|rule| rule.path == path) {
            rule.verify(&final_uri)?;
            let file = paths::open_file(rule.parent.try_clone(&final_uri)?, &path, &final_uri)?;
            if !paths::same_stamp(&rule.stamp, &file.stamp) {
                return Err(failure(&final_uri, "changed"));
            }
            return Ok(LoadedResource {
                reader: Box::new(reader::ResourceReader::new(file, final_uri.clone())),
                final_uri,
            });
        }
        for directory in self.base.iter().chain(self.directories.iter()) {
            let Ok(relative) = path.strip_prefix(&directory.path) else {
                continue;
            };
            if relative.as_os_str().is_empty() {
                return Err(failure(&final_uri, "not_file"));
            }
            directory.verify(&final_uri)?;
            let parent = relative.parent().unwrap_or_else(|| Path::new(""));
            let parent = directory.descend(parent, &final_uri)?;
            let file = paths::open_file(parent, &path, &final_uri)?;
            return Ok(LoadedResource {
                reader: Box::new(reader::ResourceReader::new(file, final_uri.clone())),
                final_uri,
            });
        }
        Err(failure(&final_uri, "unauthorized"))
    }
}

impl ResourceLoader for ResourceAccess {
    fn load(&mut self, request: ResourceRequest) -> Result<LoadedResource, ResourceFailure> {
        // public_id/resource_type/flags cannot expand filesystem authority.
        self.open_resource(&request.url)
    }
}

fn failure(url: &str, code: &str) -> ResourceFailure {
    ResourceFailure {
        url: url.into(),
        code: code.into(),
    }
}

fn file_uri(path: &Path) -> Result<String, ResourceFailure> {
    let uri =
        Url::from_file_path(path).map_err(|_| failure(&path.to_string_lossy(), "invalid_path"))?;
    let decoded = uri
        .to_file_path()
        .map_err(|_| failure(uri.as_str(), "invalid_path"))?;
    if paths::selected_path(&decoded)? != path {
        return Err(failure(uri.as_str(), "invalid_path"));
    }
    Ok(uri.into())
}

#[cfg(test)]
mod tests;
