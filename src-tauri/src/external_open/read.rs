// Dedicated external-document reader. Reuses the held-directory/no-link read
// checks in workspace/paths.rs, while leaving ordinary picker reads unchanged.
use crate::files::FileError;
#[cfg(test)]
use crate::files::MAX_FILE_BYTES;
use cap_fs_ext::{DirExt, FollowSymlinks, MetadataExt, OpenOptionsFollowExt};
use cap_std::fs::{Dir, Metadata, OpenOptions};
use std::path::{Component, Path, PathBuf};

#[derive(Clone, Copy, Eq, PartialEq)]
struct Identity {
    device: u64,
    inode: u64,
}
impl Identity {
    fn of(metadata: &Metadata) -> Self {
        Self {
            device: metadata.dev(),
            inode: metadata.ino(),
        }
    }
}

#[cfg(test)]
pub(crate) fn read_bytes(path: &Path) -> Result<(PathBuf, Vec<u8>), FileError> {
    read_before_open(path, || {})
}

pub(crate) fn open_document(path: &Path) -> Result<(PathBuf, std::fs::File), FileError> {
    verified(path, || {}, |file| Ok(file.try_clone()?.into_std()))
}

#[cfg(test)]
pub(super) fn read_before_open(
    path: &Path,
    before_open: impl FnOnce(),
) -> Result<(PathBuf, Vec<u8>), FileError> {
    verified(path, before_open, |file| {
        crate::files::stream::read_bounded(file, MAX_FILE_BYTES)
    })
}

fn verified<T>(
    path: &Path,
    before_open: impl FnOnce(),
    read: impl FnOnce(&mut cap_std::fs::File) -> Result<T, FileError>,
) -> Result<(PathBuf, T), FileError> {
    if !path.is_absolute() {
        return Err(super::arguments::argument());
    }
    let parent_path = path.parent().ok_or_else(super::arguments::argument)?;
    let name = path.file_name().ok_or_else(super::arguments::argument)?;
    let (parent, chain) = open_parent(parent_path)?;
    let selected = parent.symlink_metadata(name)?;
    ordinary(&selected)?;
    before_open();
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    #[cfg(unix)]
    {
        use cap_std::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use cap_std::fs::OpenOptionsExt;
        options.custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let mut file = parent.open_with(name, &options)?;
    let before = file.metadata()?;
    ordinary(&before)?;
    if !same(&selected, &before) {
        return Err(changed());
    }
    let bytes = read(&mut file)?;
    let after = file.metadata()?;
    let (current_parent, current_chain) = open_parent(parent_path)?;
    let named = current_parent.symlink_metadata(name)?;
    ordinary(&named)?;
    if chain != current_chain || !same(&before, &after) || !same(&after, &named) {
        return Err(changed());
    }
    // Normalize only after all original components have passed no-link checks.
    // Validate the resulting spelling as well before registering it for Save.
    let normalized = path.canonicalize()?;
    let canonical_parent = normalized.parent().ok_or_else(changed)?;
    let canonical_name = normalized.file_name().ok_or_else(changed)?;
    let (canonical_directory, _) = open_parent(canonical_parent)?;
    let canonical = canonical_directory.symlink_metadata(canonical_name)?;
    ordinary(&canonical)?;
    if !same(&after, &canonical) {
        return Err(changed());
    }
    let (final_parent, final_chain) = open_parent(parent_path)?;
    let final_name = final_parent.symlink_metadata(name)?;
    ordinary(&final_name)?;
    if chain != final_chain || !same(&after, &final_name) || !same(&after, &file.metadata()?) {
        return Err(changed());
    }
    Ok((normalized, bytes))
}

fn open_parent(path: &Path) -> Result<(Dir, Vec<Identity>), FileError> {
    let mut anchor = PathBuf::new();
    let mut names = Vec::new();
    for component in path.components() {
        match component {
            Component::Prefix(_) | Component::RootDir => anchor.push(component.as_os_str()),
            Component::Normal(name) => names.push(name),
            _ => return Err(super::arguments::argument()),
        }
    }
    let mut directory = Dir::open_ambient_dir(anchor, cap_std::ambient_authority())?;
    let mut chain = vec![Identity::of(&directory.dir_metadata()?)];
    for name in names {
        let before = directory.symlink_metadata(name)?;
        reject_link(&before)?;
        if !before.is_dir() {
            return Err(FileError::new(
                "notFile",
                "external file parent is not a directory",
            ));
        }
        let next = directory.open_dir_nofollow(name)?;
        let opened = next.dir_metadata()?;
        reject_link(&opened)?;
        if Identity::of(&before) != Identity::of(&opened) {
            return Err(changed());
        }
        chain.push(Identity::of(&opened));
        directory = next;
    }
    Ok((directory, chain))
}

fn reject_link(metadata: &Metadata) -> Result<(), FileError> {
    let linked = metadata.is_symlink();
    #[cfg(windows)]
    let linked = {
        use cap_std::fs::MetadataExt as WindowsMetadataExt;
        linked || metadata.file_attributes() & 0x400 != 0
    };
    if linked {
        Err(FileError::new(
            "externalOpenLink",
            "external file links are not supported",
        ))
    } else {
        Ok(())
    }
}
fn ordinary(metadata: &Metadata) -> Result<(), FileError> {
    reject_link(metadata)?;
    if metadata.is_file() {
        Ok(())
    } else {
        Err(FileError::new(
            "notFile",
            "external document must be an ordinary file",
        ))
    }
}
fn same(left: &Metadata, right: &Metadata) -> bool {
    let equal = Identity::of(left) == Identity::of(right)
        && left.len() == right.len()
        && left.modified().ok() == right.modified().ok();
    #[cfg(unix)]
    let equal = {
        use cap_std::fs::MetadataExt as UnixMetadataExt;
        equal && left.ctime() == right.ctime() && left.ctime_nsec() == right.ctime_nsec()
    };
    equal
}
fn changed() -> FileError {
    FileError::new(
        "externalOpenChanged",
        "external document changed while reading",
    )
}
