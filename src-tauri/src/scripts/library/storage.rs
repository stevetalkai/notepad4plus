use super::platform;
use crate::files::FileError;
use cap_fs_ext::{DirExt, FollowSymlinks, MetadataExt, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, Metadata, OpenOptions};
use sha2::{Digest, Sha256};
use std::{
    ffi::OsString,
    io::{Read, Seek, SeekFrom, Write},
    path::{Component, Path, PathBuf},
};

pub(super) const MAX_LIBRARY_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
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

#[derive(Clone)]
struct Stamp {
    metadata: Metadata,
    sha256: String,
}

pub struct DataFile {
    requested_parent: PathBuf,
    normalized_parent: PathBuf,
    parent: Dir,
    parent_identity: Identity,
    name: OsString,
    expected: Option<Stamp>,
    pub poisoned: bool,
}

impl DataFile {
    pub fn open(path: &Path) -> Result<(Self, Option<Vec<u8>>), FileError> {
        Self::open_parent(path, true)
    }

    pub(super) fn open_existing_parent(path: &Path) -> Result<(Self, Option<Vec<u8>>), FileError> {
        Self::open_parent(path, false)
    }

    fn open_parent(path: &Path, create_parent: bool) -> Result<(Self, Option<Vec<u8>>), FileError> {
        if !path.is_absolute() || path.file_name().is_none() {
            return Err(error(
                "scriptLibraryUnavailable",
                "absolute storage file required",
            ));
        }
        let requested_parent = path
            .parent()
            .ok_or_else(|| error("scriptLibraryUnavailable", "storage parent required"))?
            .to_path_buf();
        let (normalized_parent, parent) = if create_parent {
            prepare_parent(&requested_parent)?
        } else {
            let normalized = normalize_existing_parent(&requested_parent)?;
            let parent = open_absolute(&normalized)?;
            (normalized, parent)
        };
        let parent_identity = Identity::of(&parent.dir_metadata().map_err(read_error)?);
        let mut store = Self {
            requested_parent,
            normalized_parent,
            parent,
            parent_identity,
            name: path.file_name().expect("checked basename").to_owned(),
            expected: None,
            poisoned: false,
        };
        let bytes = match store.read_current()? {
            Some((bytes, stamp)) => {
                store.expected = Some(stamp);
                Some(bytes)
            }
            None => None,
        };
        Ok((store, bytes))
    }

    pub fn version(&self) -> Option<String> {
        self.expected.as_ref().map(|stamp| stamp.sha256.clone())
    }

    pub fn writable(&self) -> bool {
        !self.poisoned
            && self
                .parent
                .dir_metadata()
                .is_ok_and(|metadata| !metadata.permissions().readonly())
            && !self
                .expected
                .as_ref()
                .is_some_and(|stamp| stamp.metadata.permissions().readonly())
    }

    fn parent_current(&self) -> Result<(), FileError> {
        let selected = normalize_existing_parent(&self.requested_parent).map_err(|_| changed())?;
        if selected != self.normalized_parent {
            return Err(changed());
        }
        let current = open_absolute(&selected).map_err(|_| changed())?;
        if Identity::of(&current.dir_metadata().map_err(|_| changed())?) != self.parent_identity
            || Identity::of(&self.parent.dir_metadata().map_err(|_| changed())?)
                != self.parent_identity
        {
            return Err(changed());
        }
        Ok(())
    }

    fn read_current(&self) -> Result<Option<(Vec<u8>, Stamp)>, FileError> {
        self.parent_current()?;
        let before = match self.parent.symlink_metadata(&self.name) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(read_error(error)),
        };
        ordinary(&before)?;
        #[cfg(any(target_os = "macos", windows))]
        {
            // Refuse a spelling replacement even on a case-insensitive filesystem.
            if !self
                .parent
                .entries()
                .map_err(read_error)?
                .any(|entry| entry.is_ok_and(|entry| entry.file_name() == self.name))
            {
                return Err(changed());
            }
        }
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
            options.custom_flags(
                windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT,
            );
        }
        let mut file = self
            .parent
            .open_with(&self.name, &options)
            .map_err(read_error)?;
        let opened = file.metadata().map_err(read_error)?;
        ordinary(&opened)?;
        if !same_metadata(&before, &opened) {
            return Err(changed());
        }
        let bytes = bounded_read(&mut file, &opened)?;
        let after = file.metadata().map_err(read_error)?;
        let current = self
            .parent
            .symlink_metadata(&self.name)
            .map_err(|_| changed())?;
        ordinary(&current)?;
        if !same_metadata(&opened, &after)
            || !same_metadata(&after, &current)
            || bytes.len() as u64 != after.len()
        {
            return Err(changed());
        }
        self.parent_current()?;
        let stamp = Stamp {
            metadata: after,
            sha256: hash(&bytes),
        };
        Ok(Some((bytes, stamp)))
    }

    pub(super) fn check_expected(&self) -> Result<(), FileError> {
        let current = self.read_current()?;
        match (&self.expected, current) {
            (None, None) => Ok(()),
            (Some(expected), Some((_, actual)))
                if expected.sha256 == actual.sha256
                    && same_metadata(&expected.metadata, &actual.metadata) =>
            {
                Ok(())
            }
            _ => Err(changed()),
        }
    }

    pub fn write(&mut self, bytes: &[u8]) -> Result<(), FileError> {
        self.write_with_hook(bytes, |_| Ok(()))
    }

    pub(super) fn write_with_hook(
        &mut self,
        bytes: &[u8],
        before_commit: impl FnOnce(&Path) -> Result<(), FileError>,
    ) -> Result<(), FileError> {
        self.write_with_hooks(bytes, before_commit, || Ok(()))
    }

    pub(super) fn write_with_hooks(
        &mut self,
        bytes: &[u8],
        before_commit: impl FnOnce(&Path) -> Result<(), FileError>,
        after_commit: impl FnOnce() -> Result<(), FileError>,
    ) -> Result<(), FileError> {
        if bytes.len() as u64 > MAX_LIBRARY_BYTES {
            return Err(too_large());
        }
        if self.poisoned {
            return Err(error(
                "scriptLibraryUnavailable",
                "reload required after uncertain write",
            ));
        }
        self.check_expected()?;
        if !self.writable() {
            return Err(write_error("read-only script storage"));
        }
        let temporary: OsString = format!(".script-library-{}.tmp", uuid::Uuid::new_v4()).into();
        let mut file = self
            .parent
            .open_with(&temporary, &platform::temporary_options())
            .map_err(write_error)?;
        let identity = Identity::of(&file.metadata().map_err(write_error)?);
        let result = self.stage_and_commit(
            &temporary,
            &mut file,
            identity,
            bytes,
            before_commit,
            after_commit,
        );
        self.cleanup(&temporary, &file, identity);
        result
    }

    fn stage_and_commit(
        &mut self,
        temporary: &OsString,
        file: &mut File,
        identity: Identity,
        bytes: &[u8],
        before_commit: impl FnOnce(&Path) -> Result<(), FileError>,
        after_commit: impl FnOnce() -> Result<(), FileError>,
    ) -> Result<(), FileError> {
        if let Some(expected) = &self.expected {
            file.set_permissions(expected.metadata.permissions())
                .map_err(write_error)?;
        }
        file.write_all(bytes).map_err(write_error)?;
        file.sync_all().map_err(write_error)?;
        before_commit(&self.normalized_parent.join(temporary))?;
        let staged = file.metadata().map_err(write_error)?;
        ordinary(&staged)?;
        let named = self
            .parent
            .symlink_metadata(temporary)
            .map_err(|_| changed())?;
        ordinary(&named)?;
        if Identity::of(&staged) != identity || !same_metadata(&staged, &named) {
            return Err(changed());
        }
        file.seek(SeekFrom::Start(0)).map_err(write_error)?;
        let staged_bytes = bounded_read(file, &staged)?;
        let new_hash = hash(bytes);
        if hash(&staged_bytes) != new_hash
            || !same_metadata(&staged, &file.metadata().map_err(write_error)?)
        {
            return Err(changed());
        }
        drop(staged_bytes);
        self.check_expected()?;
        self.parent_current()?;
        if let Err(commit_error) = platform::commit(
            &self.parent,
            file,
            temporary,
            &self.name,
            self.expected.is_some(),
        ) {
            // A failed syscall alone cannot prove the target has not changed concurrently.
            if self.check_expected().is_err() {
                self.poisoned = true;
            }
            return Err(write_error(commit_error));
        }
        let committed = (|| {
            after_commit()?;
            platform::sync_parent(&self.parent).map_err(write_error)?;
            let (_, stamp) = self.read_current()?.ok_or_else(changed)?;
            if Identity::of(&stamp.metadata) != identity || stamp.sha256 != new_hash {
                return Err(changed());
            }
            Ok(stamp)
        })();
        match committed {
            Ok(stamp) => {
                self.expected = Some(stamp);
                Ok(())
            }
            Err(error) => {
                self.poisoned = true;
                Err(write_error(error.detail))
            }
        }
    }

    fn cleanup(&self, temporary: &OsString, file: &File, identity: Identity) {
        if self
            .parent
            .symlink_metadata(temporary)
            .is_ok_and(|metadata| {
                ordinary(&metadata).is_ok() && Identity::of(&metadata) == identity
            })
            && file
                .metadata()
                .is_ok_and(|metadata| Identity::of(&metadata) == identity)
        {
            let _ = platform::remove_owned(&self.parent, file, temporary);
        }
    }
}

pub(super) fn prepare_parent(requested: &Path) -> Result<(PathBuf, Dir), FileError> {
    if !requested.is_absolute()
        || requested
            .components()
            .any(|component| matches!(component, Component::CurDir | Component::ParentDir))
    {
        return Err(error(
            "scriptLibraryUnavailable",
            "normal absolute parent required",
        ));
    }
    let mut existing = requested.to_path_buf();
    let mut missing = Vec::new();
    loop {
        match std::fs::symlink_metadata(&existing) {
            Ok(_) => break,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                missing.push(
                    existing
                        .file_name()
                        .ok_or_else(error_invalid_parent)?
                        .to_owned(),
                );
                existing = existing
                    .parent()
                    .ok_or_else(error_invalid_parent)?
                    .to_path_buf();
            }
            Err(error) => return Err(read_error(error)),
        }
    }
    let mut normalized = normalize_existing_parent(&existing)?;
    let mut parent = open_absolute(&normalized)?;
    for name in missing.into_iter().rev() {
        match parent.create_dir(&name) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(read_error(error)),
        }
        let metadata = parent.symlink_metadata(&name).map_err(read_error)?;
        directory(&metadata)?;
        let opened = parent.open_dir_nofollow(&name).map_err(read_error)?;
        if Identity::of(&metadata) != Identity::of(&opened.dir_metadata().map_err(read_error)?) {
            return Err(changed());
        }
        normalized.push(name);
        parent = opened;
    }
    Ok((normalized, parent))
}

fn error_invalid_parent() -> FileError {
    error("scriptLibraryUnavailable", "invalid storage parent")
}

fn normalize_existing_parent(path: &Path) -> Result<PathBuf, FileError> {
    let metadata =
        Metadata::from_just_metadata(std::fs::symlink_metadata(path).map_err(read_error)?);
    directory(&metadata)?;
    // Permit stable OS ancestor aliases (for example macOS /var), but never a selected
    // parent link. Subsequent operations check both this original spelling and identity.
    Ok(match (path.parent(), path.file_name()) {
        (Some(parent), Some(name)) => parent.canonicalize().map_err(read_error)?.join(name),
        _ => path.canonicalize().map_err(read_error)?,
    })
}

fn open_absolute(path: &Path) -> Result<Dir, FileError> {
    let mut anchor = PathBuf::new();
    let mut names = Vec::new();
    for component in path.components() {
        match component {
            Component::Prefix(_) | Component::RootDir => anchor.push(component.as_os_str()),
            Component::Normal(name) => names.push(name),
            _ => return Err(error_invalid_parent()),
        }
    }
    let mut current =
        Dir::open_ambient_dir(anchor, cap_std::ambient_authority()).map_err(read_error)?;
    for name in names {
        let before = current.symlink_metadata(name).map_err(read_error)?;
        directory(&before)?;
        let next = current.open_dir_nofollow(name).map_err(read_error)?;
        if Identity::of(&before) != Identity::of(&next.dir_metadata().map_err(read_error)?) {
            return Err(changed());
        }
        current = next;
    }
    Ok(current)
}

fn reject_link(metadata: &Metadata) -> Result<(), FileError> {
    let link = metadata.is_symlink();
    #[cfg(windows)]
    let link = {
        use cap_std::fs::MetadataExt;
        link || metadata.file_attributes() & 0x400 != 0
    };
    if link {
        Err(error(
            "scriptLibraryUnavailable",
            "storage links are not allowed",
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
        Err(error(
            "scriptLibraryUnavailable",
            "ordinary storage file required",
        ))
    }
}

fn directory(metadata: &Metadata) -> Result<(), FileError> {
    reject_link(metadata)?;
    if metadata.is_dir() {
        Ok(())
    } else {
        Err(error_invalid_parent())
    }
}

fn same_metadata(left: &Metadata, right: &Metadata) -> bool {
    let equal = Identity::of(left) == Identity::of(right)
        && left.len() == right.len()
        && left.modified().ok() == right.modified().ok();
    #[cfg(unix)]
    let equal = {
        use cap_std::fs::MetadataExt;
        equal && left.ctime() == right.ctime() && left.ctime_nsec() == right.ctime_nsec()
    };
    equal
}

fn bounded_read(file: &mut File, metadata: &Metadata) -> Result<Vec<u8>, FileError> {
    if metadata.len() > MAX_LIBRARY_BYTES {
        return Err(too_large());
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_LIBRARY_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(read_error)?;
    if bytes.len() as u64 > MAX_LIBRARY_BYTES {
        return Err(too_large());
    }
    Ok(bytes)
}

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn error(code: &'static str, detail: impl Into<String>) -> FileError {
    FileError::new(code, detail)
}
fn read_error(detail: impl ToString) -> FileError {
    error("scriptLibraryRead", detail.to_string())
}
fn write_error(detail: impl ToString) -> FileError {
    error("scriptLibraryWrite", detail.to_string())
}
fn changed() -> FileError {
    error(
        "scriptLibraryChanged",
        "loaded storage bytes, identity or parent changed; reload required",
    )
}
fn too_large() -> FileError {
    error(
        "scriptLibraryTooLarge",
        "script library storage exceeds 64 MiB",
    )
}
