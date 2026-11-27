use super::{failure, paths, ResourceFailure};
use cap_fs_ext::MetadataExt;
use cap_std::fs::Metadata;
use std::path::{Path, PathBuf};

/// cap-fs-ext uses device/inode on Unix and volume/file-index on Windows.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Identity {
    pub device: u64,
    pub inode: u64,
}

impl Identity {
    pub(super) fn of(metadata: &Metadata) -> Self {
        Self {
            device: metadata.dev(),
            inode: metadata.ino(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct FileGrant {
    #[serde(with = "super::path_serde")]
    pub path: PathBuf,
    pub identity: Identity,
    /// The selected file's parent chain, not an authorization for that parent.
    pub parent_chain: Vec<Identity>,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct DirectoryGrant {
    #[serde(with = "super::path_serde")]
    pub path: PathBuf,
    pub identity: Identity,
    /// Includes this directory; changes above the selected root also invalidate it.
    pub parent_chain: Vec<Identity>,
}

#[allow(dead_code)] // Consumed by the system-picker/session adapter in the next batch.
pub(crate) fn grant_file(path: &Path) -> Result<FileGrant, ResourceFailure> {
    let path = paths::selected_path(path)?;
    let url = path.to_string_lossy();
    let parent = paths::open_directory(
        path.parent().ok_or_else(|| failure(&url, "invalid_path"))?,
        &url,
    )?;
    let file = paths::open_file(parent, &path, &url)?;
    file.verify(&url)?;
    Ok(FileGrant {
        path,
        identity: Identity::of(&file.stamp),
        parent_chain: file.parent.chain,
    })
}

#[allow(dead_code)] // Consumed by the system-picker/session adapter in the next batch.
pub(crate) fn grant_directory(path: &Path) -> Result<DirectoryGrant, ResourceFailure> {
    let path = paths::selected_path(path)?;
    let directory = paths::open_directory(&path, &path.to_string_lossy())?;
    directory.verify(&path.to_string_lossy())?;
    Ok(DirectoryGrant {
        path,
        identity: *directory.chain.last().expect("directory contains anchor"),
        parent_chain: directory.chain,
    })
}

pub(super) fn prepare_file(grant: FileGrant) -> Result<paths::FileSnapshot, ResourceFailure> {
    let path = paths::selected_path(&grant.path)?;
    let url = path.to_string_lossy();
    let parent = paths::open_directory(
        path.parent().ok_or_else(|| failure(&url, "invalid_path"))?,
        &url,
    )?;
    if parent.chain != grant.parent_chain {
        return Err(failure(&url, "changed"));
    }
    let file = paths::open_file(parent, &path, &url)?;
    if Identity::of(&file.stamp) != grant.identity {
        return Err(failure(&url, "changed"));
    }
    file.verify(&url)?;
    Ok(file)
}

pub(super) fn prepare_directory(
    grant: DirectoryGrant,
) -> Result<paths::DirectorySnapshot, ResourceFailure> {
    let path = paths::selected_path(&grant.path)?;
    let url = path.to_string_lossy();
    let directory = paths::open_directory(&path, &url)?;
    if directory.chain != grant.parent_chain || directory.chain.last() != Some(&grant.identity) {
        return Err(failure(&url, "changed"));
    }
    directory.verify(&url)?;
    Ok(directory)
}
