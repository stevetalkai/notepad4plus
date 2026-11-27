// Held-directory reads follow yaml_schema/local.rs and workspace/paths.rs.
use super::{failure, Identity, ResourceFailure};
use cap_fs_ext::{DirExt, FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, Metadata, OpenOptions};
use std::path::{Component, Path, PathBuf};

pub(super) struct DirectorySnapshot {
    pub path: PathBuf,
    pub chain: Vec<Identity>,
    // Keeping all ancestors alive also prevents directory identity reuse.
    handles: Vec<Dir>,
}

impl DirectorySnapshot {
    fn directory(&self) -> &Dir {
        self.handles.last().expect("directory contains anchor")
    }

    pub(super) fn try_clone(&self, url: &str) -> Result<Self, ResourceFailure> {
        Ok(Self {
            path: self.path.clone(),
            chain: self.chain.clone(),
            handles: self
                .handles
                .iter()
                .map(|dir| dir.try_clone().map_err(|_| failure(url, "read_failed")))
                .collect::<Result<_, _>>()?,
        })
    }

    pub(super) fn verify(&self, url: &str) -> Result<(), ResourceFailure> {
        let current = open_directory(&self.path, url)?;
        let held = self
            .directory()
            .dir_metadata()
            .map_err(|_| failure(url, "changed"))?;
        directory(&held, url)?;
        if self.chain != current.chain || self.chain.last() != Some(&Identity::of(&held)) {
            return Err(failure(url, "changed"));
        }
        Ok(())
    }

    pub(super) fn descend(&self, relative: &Path, url: &str) -> Result<Self, ResourceFailure> {
        let mut next = self.try_clone(url)?;
        for part in relative.components() {
            let Component::Normal(name) = part else {
                return Err(failure(url, "invalid_path"));
            };
            let before = next
                .directory()
                .symlink_metadata(name)
                .map_err(|_| failure(url, "read_failed"))?;
            directory(&before, url)?;
            let opened = next
                .directory()
                .open_dir_nofollow(name)
                .map_err(|_| failure(url, "read_failed"))?;
            let stamp = opened
                .dir_metadata()
                .map_err(|_| failure(url, "read_failed"))?;
            directory(&stamp, url)?;
            if Identity::of(&before) != Identity::of(&stamp) {
                return Err(failure(url, "changed"));
            }
            next.path.push(name);
            next.chain.push(Identity::of(&stamp));
            next.handles.push(opened);
        }
        Ok(next)
    }
}

pub(super) struct FileSnapshot {
    pub path: PathBuf,
    pub parent: DirectorySnapshot,
    pub file: File,
    pub stamp: Metadata,
}

impl FileSnapshot {
    pub(super) fn verify(&self, url: &str) -> Result<(), ResourceFailure> {
        self.parent.verify(url)?;
        let name = self
            .path
            .file_name()
            .ok_or_else(|| failure(url, "invalid_path"))?;
        let named = self
            .parent
            .directory()
            .symlink_metadata(name)
            .map_err(|_| failure(url, "changed"))?;
        ordinary(&named, url)?;
        let held = self.file.metadata().map_err(|_| failure(url, "changed"))?;
        ordinary(&held, url)?;
        if !same_stamp(&self.stamp, &held) || !same_stamp(&held, &named) {
            return Err(failure(url, "changed"));
        }
        // The path check cannot approve a replacement that occurs while statting the name.
        self.parent.verify(url)?;
        let final_held = self.file.metadata().map_err(|_| failure(url, "changed"))?;
        let final_named = self
            .parent
            .directory()
            .symlink_metadata(name)
            .map_err(|_| failure(url, "changed"))?;
        ordinary(&final_named, url)?;
        if !same_stamp(&held, &final_held) || !same_stamp(&final_held, &final_named) {
            return Err(failure(url, "changed"));
        }
        Ok(())
    }
}

pub(super) fn selected_path(path: &Path) -> Result<PathBuf, ResourceFailure> {
    let url = path.to_string_lossy();
    if !path.is_absolute() {
        return Err(failure(&url, "invalid_path"));
    }
    let mut selected = PathBuf::new();
    for part in path.components() {
        match part {
            #[cfg(windows)]
            Component::Prefix(prefix) => match prefix.kind() {
                std::path::Prefix::Disk(drive) | std::path::Prefix::VerbatimDisk(drive) => {
                    selected.push(format!("{}:", char::from(drive.to_ascii_uppercase())))
                }
                _ => return Err(failure(&url, "unsupported_url")),
            },
            Component::RootDir | Component::Normal(_) => selected.push(part.as_os_str()),
            _ => return Err(failure(&url, "invalid_path")),
        }
    }
    Ok(selected)
}

pub(super) fn open_directory(path: &Path, url: &str) -> Result<DirectorySnapshot, ResourceFailure> {
    let path = selected_path(path)?;
    let mut anchor = PathBuf::new();
    let mut names = Vec::new();
    for part in path.components() {
        match part {
            Component::Prefix(_) | Component::RootDir => anchor.push(part.as_os_str()),
            Component::Normal(name) => names.push(name),
            _ => return Err(failure(url, "invalid_path")),
        }
    }
    let root = Dir::open_ambient_dir(&anchor, cap_std::ambient_authority())
        .map_err(|_| failure(url, "read_failed"))?;
    let stamp = root
        .dir_metadata()
        .map_err(|_| failure(url, "read_failed"))?;
    directory(&stamp, url)?;
    let snapshot = DirectorySnapshot {
        path: anchor,
        chain: vec![Identity::of(&stamp)],
        handles: vec![root],
    };
    let relative: PathBuf = names.into_iter().collect();
    snapshot.descend(&relative, url)
}

pub(super) fn open_file(
    parent: DirectorySnapshot,
    path: &Path,
    url: &str,
) -> Result<FileSnapshot, ResourceFailure> {
    let name = path
        .file_name()
        .ok_or_else(|| failure(url, "invalid_path"))?;
    if path.parent() != Some(parent.path.as_path()) {
        return Err(failure(url, "invalid_path"));
    }
    parent.verify(url)?;
    let before = parent
        .directory()
        .symlink_metadata(name)
        .map_err(|_| failure(url, "read_failed"))?;
    ordinary(&before, url)?;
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
    let file = parent
        .directory()
        .open_with(name, &options)
        .map_err(|_| failure(url, "read_failed"))?;
    let stamp = file.metadata().map_err(|_| failure(url, "read_failed"))?;
    ordinary(&stamp, url)?;
    if !same_stamp(&before, &stamp) {
        return Err(failure(url, "changed"));
    }
    let snapshot = FileSnapshot {
        path: path.into(),
        parent,
        file,
        stamp,
    };
    snapshot.verify(url)?;
    Ok(snapshot)
}

fn reject_link(metadata: &Metadata, url: &str) -> Result<(), ResourceFailure> {
    let linked = metadata.is_symlink();
    #[cfg(windows)]
    let linked = {
        use cap_std::fs::MetadataExt as WindowsMetadataExt;
        linked || metadata.file_attributes() & 0x400 != 0
    };
    if linked {
        Err(failure(url, "link"))
    } else {
        Ok(())
    }
}

fn directory(metadata: &Metadata, url: &str) -> Result<(), ResourceFailure> {
    reject_link(metadata, url)?;
    if metadata.is_dir() {
        Ok(())
    } else {
        Err(failure(url, "not_file"))
    }
}

pub(super) fn ordinary(metadata: &Metadata, url: &str) -> Result<(), ResourceFailure> {
    reject_link(metadata, url)?;
    if metadata.is_file() {
        Ok(())
    } else {
        Err(failure(url, "not_file"))
    }
}

pub(super) fn same_stamp(left: &Metadata, right: &Metadata) -> bool {
    let same = Identity::of(left) == Identity::of(right)
        && left.len() == right.len()
        && left.modified().ok() == right.modified().ok();
    #[cfg(unix)]
    let same = {
        use cap_std::fs::MetadataExt;
        same && left.ctime() == right.ctime() && left.ctime_nsec() == right.ctime_nsec()
    };
    same
}
