use crate::files::{FileError, MAX_FILE_BYTES};
use cap_fs_ext::{DirExt, FollowSymlinks, MetadataExt, OpenOptionsFollowExt};
use cap_std::fs::{Dir, Metadata, OpenOptions};
use std::{
    ffi::OsString,
    path::{Component, Path, PathBuf},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Identity {
    device: u64,
    inode: u64,
}

impl Identity {
    pub fn of(metadata: &Metadata) -> Self {
        Self {
            device: metadata.dev(),
            inode: metadata.ino(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Node {
    pub relative: PathBuf,
    pub chain: Vec<(OsString, Identity)>,
    pub is_directory: bool,
}

pub fn reject_link(metadata: &Metadata) -> Result<(), FileError> {
    let is_link = metadata.is_symlink();
    #[cfg(windows)]
    let is_link = {
        use cap_std::fs::MetadataExt as WindowsMetadataExt;
        is_link || metadata.file_attributes() & 0x400 != 0
    };
    if is_link {
        return Err(FileError::new(
            "workspaceLink",
            "links are not workspace nodes",
        ));
    }
    Ok(())
}

pub fn check_relative(path: &Path) -> Result<(), FileError> {
    if path
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err(FileError::new(
            "workspacePath",
            "normal relative components required",
        ));
    }
    Ok(())
}

/// Only the user-selected absolute root grants ambient access. All later reads are relative.
pub(super) fn open_absolute_directory(path: &Path) -> Result<Dir, FileError> {
    if !path.is_absolute() {
        return Err(FileError::new(
            "workspacePath",
            "absolute selected root required",
        ));
    }
    let mut anchor = PathBuf::new();
    let mut names = Vec::new();
    for component in path.components() {
        match component {
            Component::Prefix(_) | Component::RootDir => anchor.push(component.as_os_str()),
            Component::Normal(name) => names.push(name),
            _ => return Err(FileError::new("workspacePath", "invalid root components")),
        }
    }
    let mut directory = Dir::open_ambient_dir(anchor, cap_std::ambient_authority())?;
    for name in names {
        let metadata = directory.symlink_metadata(name)?;
        reject_link(&metadata)?;
        if !metadata.is_dir() {
            return Err(FileError::new("workspaceNode", "directory required"));
        }
        let next = directory.open_dir_nofollow(name)?;
        let opened = next.dir_metadata()?;
        reject_link(&opened)?;
        if Identity::of(&metadata) != Identity::of(&opened) {
            return Err(changed());
        }
        directory = next;
    }
    Ok(directory)
}

pub fn selected_root(path: &Path) -> Result<(PathBuf, Dir, Identity), FileError> {
    let metadata = std::fs::symlink_metadata(path)?;
    reject_link(&Metadata::from_just_metadata(metadata))?;
    // Normalize ancestors, then open the selected last component without following links.
    // Canonicalizing the complete selection first would follow a last-component replacement.
    let selected = match (path.parent(), path.file_name()) {
        (Some(parent), Some(name)) => parent.canonicalize()?.join(name),
        _ => path.to_path_buf(),
    };
    let selected_directory = open_absolute_directory(&selected)?;
    let selected_identity = Identity::of(&selected_directory.dir_metadata()?);
    let normalized = path.canonicalize()?;
    let directory = open_absolute_directory(&normalized)?;
    if selected_identity != Identity::of(&directory.dir_metadata()?) {
        return Err(changed());
    }
    // Enumeration must be readable before replacing the old root.
    directory.entries()?.next().transpose()?;
    let identity = Identity::of(&directory.dir_metadata()?);
    Ok((normalized, directory, identity))
}

pub fn root_is_current(path: &Path, identity: Identity) -> Result<(), FileError> {
    let current = open_absolute_directory(path)?;
    if Identity::of(&current.dir_metadata()?) != identity {
        return Err(changed());
    }
    Ok(())
}

pub(super) fn saved_root(path: &Path) -> Result<(PathBuf, Dir, Identity), FileError> {
    // Persisted paths are already canonical. Never follow a newly substituted ancestor link.
    let prepared = (|| {
        let directory = open_absolute_directory(path)?;
        directory.entries()?.next().transpose()?;
        let identity = Identity::of(&directory.dir_metadata()?);
        root_is_current(path, identity)?;
        Ok((path.to_path_buf(), directory, identity))
    })();
    prepared.map_err(|error: FileError| {
        let unavailable = error.code == "workspaceNode"
            || (error.code == "io"
                && match std::fs::symlink_metadata(path) {
                    Err(error) => matches!(
                        error.kind(),
                        std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
                    ),
                    Ok(metadata) => !metadata.is_dir() && !metadata.is_symlink(),
                });
        if unavailable {
            FileError::new("workspaceRecordUnavailable", error.detail)
        } else {
            error
        }
    })
}

pub fn open_directory(root: &Dir, node: &Node) -> Result<Dir, FileError> {
    check_relative(&node.relative)?;
    if !node.is_directory {
        return Err(FileError::new("workspaceNode", "directory node required"));
    }
    walk_directories(root, &node.chain)
}

/// Resolve a persisted annotation inside the selected handle, without requiring a tree page.
pub fn file_node(root: &Dir, relative: &Path) -> Result<Node, FileError> {
    let node = resolve_node(root, relative)?;
    if node.is_directory {
        return Err(FileError::new("notFile", "ordinary file required"));
    }
    Ok(node)
}

pub fn resolve_node(root: &Dir, relative: &Path) -> Result<Node, FileError> {
    check_relative(relative)?;
    let names: Vec<_> = relative.components().map(|part| part.as_os_str()).collect();
    if names.is_empty() {
        return Err(FileError::new("notFile", "ordinary file required"));
    }
    let mut directory = root.try_clone()?;
    let mut chain = Vec::new();
    let mut is_directory = false;
    for (index, name) in names.iter().enumerate() {
        let metadata = directory.symlink_metadata(name)?;
        #[cfg(any(target_os = "macos", windows))]
        {
            // A case-insensitive volume can still stat an obsolete spelling after a rename.
            let mut exact_name = false;
            for entry in directory.entries()? {
                if entry?.file_name() == *name {
                    exact_name = true;
                    break;
                }
            }
            if !exact_name {
                return Err(FileError::new(
                    "workspaceFileMissing",
                    "file spelling changed",
                ));
            }
        }
        reject_link(&metadata)?;
        let identity = Identity::of(&metadata);
        chain.push(((*name).to_owned(), identity));
        if index + 1 == names.len() {
            if !metadata.is_file() && !metadata.is_dir() {
                return Err(FileError::new("notFile", "ordinary file required"));
            }
            is_directory = metadata.is_dir();
        } else {
            if !metadata.is_dir() {
                return Err(FileError::new("workspaceNode", "directory required"));
            }
            let next = directory.open_dir_nofollow(name)?;
            if Identity::of(&next.dir_metadata()?) != identity {
                return Err(changed());
            }
            directory = next;
        }
    }
    Ok(Node {
        relative: relative.into(),
        chain,
        is_directory,
    })
}

fn walk_directories(root: &Dir, chain: &[(OsString, Identity)]) -> Result<Dir, FileError> {
    let mut directory = root.try_clone()?;
    for (name, identity) in chain {
        check_relative(Path::new(name))?;
        let metadata = directory.symlink_metadata(name)?;
        reject_link(&metadata)?;
        if !metadata.is_dir() || Identity::of(&metadata) != *identity {
            return Err(changed());
        }
        let next = directory.open_dir_nofollow(name)?;
        let metadata = next.dir_metadata()?;
        reject_link(&metadata)?;
        if !metadata.is_dir() || Identity::of(&metadata) != *identity {
            return Err(changed());
        }
        directory = next;
    }
    Ok(directory)
}

pub(super) fn read_file(root: &Dir, node: &Node) -> Result<Vec<u8>, FileError> {
    read_file_before_open(root, node, || {})
}

pub(super) fn read_file_before_open(
    root: &Dir,
    node: &Node,
    before_open: impl FnOnce(),
) -> Result<Vec<u8>, FileError> {
    with_verified_file(root, node, before_open, |file| {
        crate::files::stream::read_bounded(file, MAX_FILE_BYTES)
    })
}

pub(super) fn with_verified_file<T>(
    root: &Dir,
    node: &Node,
    before_open: impl FnOnce(),
    read: impl FnOnce(&mut cap_std::fs::File) -> Result<T, FileError>,
) -> Result<T, FileError> {
    check_relative(&node.relative)?;
    if node.is_directory {
        return Err(FileError::new("workspaceNode", "file node required"));
    }
    let (last, parents) = node.chain.split_last().ok_or_else(changed)?;
    let parent = walk_directories(root, parents)?;
    let metadata = parent.symlink_metadata(&last.0)?;
    reject_link(&metadata)?;
    if !metadata.is_file() || Identity::of(&metadata) != last.1 {
        return Err(changed());
    }
    before_open();
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    #[cfg(unix)]
    {
        use cap_std::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK);
    }
    let mut file = parent.open_with(&last.0, &options)?;
    let before = file.metadata()?;
    reject_link(&before)?;
    if !before.is_file() || Identity::of(&before) != last.1 {
        return Err(changed());
    }
    let bytes = read(&mut file)?;
    let after = file.metadata()?;
    let current_parent = walk_directories(root, parents)?;
    let current = current_parent.symlink_metadata(&last.0)?;
    reject_link(&current)?;
    if !same_contents_metadata(&before, &after)
        || !current.is_file()
        || Identity::of(&current) != last.1
        || !same_contents_metadata(&after, &current)
    {
        return Err(changed());
    }
    Ok(bytes)
}

pub(super) fn file_stamp(root: &Dir, node: &Node) -> Result<Metadata, FileError> {
    check_relative(&node.relative)?;
    if node.is_directory {
        return Err(FileError::new("workspaceNode", "file node required"));
    }
    let (last, parents) = node.chain.split_last().ok_or_else(changed)?;
    let parent = walk_directories(root, parents)?;
    let metadata = parent.symlink_metadata(&last.0)?;
    reject_link(&metadata)?;
    if !metadata.is_file() || Identity::of(&metadata) != last.1 {
        return Err(changed());
    }
    Ok(metadata)
}

pub fn same_contents_metadata(left: &Metadata, right: &Metadata) -> bool {
    let matches = Identity::of(left) == Identity::of(right)
        && left.len() == right.len()
        && left.modified().ok() == right.modified().ok();
    #[cfg(unix)]
    let matches = {
        use cap_std::fs::MetadataExt as UnixMetadataExt;
        matches && left.ctime() == right.ctime() && left.ctime_nsec() == right.ctime_nsec()
    };
    matches
}

pub fn changed() -> FileError {
    FileError::new("workspaceChanged", "workspace root or node changed")
}
