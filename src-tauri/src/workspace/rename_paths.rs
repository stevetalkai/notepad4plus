use super::{
    creation_paths,
    paths::{self, Identity, Node},
};
use crate::files::FileError;
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, Metadata, OpenOptions};
use std::ffi::OsStr;

pub(super) fn source(parent: &Dir, node: &Node) -> Result<(File, Metadata), FileError> {
    let (name, identity) = node.chain.last().ok_or_else(paths::changed)?;
    let before = parent.symlink_metadata(name)?;
    paths::reject_link(&before)?;
    if Identity::of(&before) != *identity
        || before.is_dir() != node.is_directory
        || (!node.is_directory && !before.is_file())
    {
        return Err(paths::changed());
    }
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    #[cfg(unix)]
    {
        use cap_std::fs::OpenOptionsExt;
        #[cfg(target_os = "linux")]
        options.custom_flags(libc::O_PATH | libc::O_NONBLOCK);
        #[cfg(target_os = "macos")]
        options.custom_flags(libc::O_EVTONLY | libc::O_NONBLOCK);
        #[cfg(not(any(target_os = "linux", target_os = "macos")))]
        options.custom_flags(libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use cap_std::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{
            DELETE, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES,
        };
        options
            .access_mode(DELETE | FILE_READ_ATTRIBUTES)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS);
    }
    let opened = parent.open_with(name, &options)?;
    let metadata = opened.metadata()?;
    paths::reject_link(&metadata)?;
    if !paths::same_contents_metadata(&before, &metadata) {
        return Err(paths::changed());
    }
    Ok((opened, metadata))
}

pub(super) fn require_source(
    root: &Dir,
    parent_node: &Node,
    node: &Node,
    source: &File,
    before: &Metadata,
) -> Result<(), FileError> {
    creation_paths::directory(root, parent_node)?;
    if paths::resolve_node(root, &node.relative)? != *node
        || !paths::same_contents_metadata(before, &source.metadata()?)
    {
        return Err(paths::changed());
    }
    let parent = creation_paths::directory(root, parent_node)?;
    if !paths::same_contents_metadata(
        before,
        &parent.symlink_metadata(&node.chain.last().ok_or_else(paths::changed)?.0)?,
    ) {
        return Err(paths::changed());
    }
    Ok(())
}

pub(super) fn exact_name(parent: &Dir, name: &OsStr) -> Result<bool, FileError> {
    for entry in parent.entries()? {
        if entry?.file_name() == name {
            return Ok(true);
        }
    }
    Ok(false)
}

// Distinguish one entry's case/normalization alias from a second hard link to the same inode.
pub(super) fn destination_alias(
    parent: &Dir,
    name: &OsStr,
    identity: Identity,
) -> Result<bool, FileError> {
    match parent.symlink_metadata(name) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
        Ok(metadata) if Identity::of(&metadata) == identity && !exact_name(parent, name)? => {
            Ok(true)
        }
        Ok(_) => Err(FileError::new(
            "workspaceNameExists",
            name.to_string_lossy(),
        )),
    }
}

pub(super) fn at_destination(
    parent: &Dir,
    name: &OsStr,
    source: &File,
    directory: bool,
) -> Result<(), FileError> {
    let current = parent.symlink_metadata(name)?;
    paths::reject_link(&current)?;
    let opened = source.metadata()?;
    if !exact_name(parent, name)?
        || Identity::of(&current) != Identity::of(&opened)
        || current.is_dir() != directory
        || (!directory && !current.is_file())
    {
        return Err(paths::changed());
    }
    Ok(())
}
