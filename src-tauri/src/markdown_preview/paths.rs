// Adapted from xml_validation/resources/paths.rs and external_open/read.rs.
// Hold ancestors and the file, reject links/reparse points, never read by a
// renderer path. Same-file content may change between requests, never mid-read.
use crate::files::FileError;
use cap_fs_ext::{DirExt, FollowSymlinks, MetadataExt, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, Metadata, OpenOptions};
use std::{
    io::{Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
};

#[derive(Clone, Copy, PartialEq, Eq)]
struct Identity(u64, u64);
impl Identity {
    fn of(meta: &Metadata) -> Self {
        Self(meta.dev(), meta.ino())
    }
}

pub(super) fn error(code: &'static str) -> FileError {
    FileError::new(code, "")
}
pub(super) fn io_error(e: std::io::Error) -> FileError {
    error(match e.kind() {
        std::io::ErrorKind::PermissionDenied => "markdownPreviewPermissionDenied",
        std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory => {
            "markdownPreviewMissing"
        }
        _ => "markdownPreviewUnavailable",
    })
}
fn reject_link(meta: &Metadata) -> Result<(), FileError> {
    let linked = meta.is_symlink();
    #[cfg(windows)]
    let linked = {
        use cap_std::fs::MetadataExt;
        linked || meta.file_attributes() & 0x400 != 0
    };
    if linked {
        Err(error("markdownPreviewLink"))
    } else {
        Ok(())
    }
}
fn ordinary(meta: &Metadata, directory: bool) -> Result<(), FileError> {
    reject_link(meta)?;
    if (directory && meta.is_dir()) || (!directory && meta.is_file()) {
        Ok(())
    } else {
        Err(error("markdownPreviewNotFile"))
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

pub(super) struct Directory {
    pub path: PathBuf,
    chain: Vec<Identity>,
    handles: Vec<Dir>,
}
impl Directory {
    fn last(&self) -> &Dir {
        self.handles.last().expect("held root directory")
    }
    pub fn open(path: &Path) -> Result<Self, FileError> {
        if !path.is_absolute() {
            return Err(error("markdownPreviewUnavailable"));
        }
        let mut anchor = PathBuf::new();
        let mut names = Vec::new();
        for part in path.components() {
            match part {
                Component::Prefix(_) | Component::RootDir => anchor.push(part.as_os_str()),
                Component::Normal(name) => names.push(name),
                _ => return Err(error("markdownPreviewUnavailable")),
            }
        }
        let root =
            Dir::open_ambient_dir(&anchor, cap_std::ambient_authority()).map_err(io_error)?;
        let meta = root.dir_metadata().map_err(io_error)?;
        ordinary(&meta, true)?;
        let mut result = Self {
            path: anchor,
            chain: vec![Identity::of(&meta)],
            handles: vec![root],
        };
        for name in names {
            let named = result.last().symlink_metadata(name).map_err(io_error)?;
            ordinary(&named, true)?;
            let opened = result.last().open_dir_nofollow(name).map_err(io_error)?;
            let held = opened.dir_metadata().map_err(io_error)?;
            ordinary(&held, true)?;
            if Identity::of(&named) != Identity::of(&held) {
                return Err(error("markdownPreviewChanged"));
            }
            result.path.push(name);
            result.chain.push(Identity::of(&held));
            result.handles.push(opened);
        }
        Ok(result)
    }
    pub fn verify(&self) -> Result<(), FileError> {
        let current = Self::open(&self.path).map_err(|_| error("markdownPreviewChanged"))?;
        let held = self
            .last()
            .dir_metadata()
            .map_err(|_| error("markdownPreviewChanged"))?;
        ordinary(&held, true)?;
        if self.chain != current.chain || self.chain.last() != Some(&Identity::of(&held)) {
            Err(error("markdownPreviewChanged"))
        } else {
            Ok(())
        }
    }
}

pub(super) struct AssetFile {
    pub path: PathBuf,
    parent: Directory,
    file: File,
    identity: Identity,
    registered: Metadata,
}
impl AssetFile {
    pub fn open(path: &Path) -> Result<Self, FileError> {
        let parent = Directory::open(
            path.parent()
                .ok_or_else(|| error("markdownPreviewNotFile"))?,
        )?;
        let name = path
            .file_name()
            .ok_or_else(|| error("markdownPreviewNotFile"))?;
        parent.verify()?;
        let before = parent.last().symlink_metadata(name).map_err(io_error)?;
        ordinary(&before, false)?;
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
        let file = parent.last().open_with(name, &options).map_err(io_error)?;
        let held = file.metadata().map_err(io_error)?;
        ordinary(&held, false)?;
        if !same_stamp(&before, &held) {
            return Err(error("markdownPreviewChanged"));
        }
        let result = Self {
            path: path.into(),
            parent,
            file,
            identity: Identity::of(&held),
            registered: held,
        };
        result.metadata()?;
        Ok(result)
    }
    pub fn metadata(&self) -> Result<Metadata, FileError> {
        self.parent.verify()?;
        let name = self
            .path
            .file_name()
            .ok_or_else(|| error("markdownPreviewChanged"))?;
        let named = self
            .parent
            .last()
            .symlink_metadata(name)
            .map_err(|_| error("markdownPreviewChanged"))?;
        let held = self
            .file
            .metadata()
            .map_err(|_| error("markdownPreviewChanged"))?;
        ordinary(&named, false)?;
        ordinary(&held, false)?;
        if self.identity != Identity::of(&held) || !same_stamp(&held, &named) {
            return Err(error("markdownPreviewChanged"));
        }
        self.parent.verify()?;
        let final_named = self
            .parent
            .last()
            .symlink_metadata(name)
            .map_err(|_| error("markdownPreviewChanged"))?;
        let final_held = self
            .file
            .metadata()
            .map_err(|_| error("markdownPreviewChanged"))?;
        ordinary(&final_named, false)?;
        if !same_stamp(&held, &final_held) || !same_stamp(&final_held, &final_named) {
            return Err(error("markdownPreviewChanged"));
        }
        Ok(final_held)
    }
    // A canvas can hold pixels from an earlier read. Copy/reveal must reject
    // content edited since registration, even while that inode still exists.
    pub fn registered_metadata(&self) -> Result<Metadata, FileError> {
        let current = self.metadata()?;
        if !same_stamp(&self.registered, &current) {
            return Err(error("markdownPreviewChanged"));
        }
        Ok(current)
    }
    pub fn read(&mut self, before_read: impl FnOnce()) -> Result<Vec<u8>, FileError> {
        let before = self.metadata()?;
        before_read();
        self.file.seek(SeekFrom::Start(0)).map_err(io_error)?;
        let size =
            usize::try_from(before.len()).map_err(|_| error("markdownPreviewUnavailable"))?;
        let mut bytes = Vec::new();
        bytes
            .try_reserve_exact(size)
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        // Initial length is the request boundary, not a new image-size feature cap.
        (&mut self.file)
            .take(before.len())
            .read_to_end(&mut bytes)
            .map_err(io_error)?;
        let after = self.metadata()?;
        if bytes.len() != size || !same_stamp(&before, &after) {
            return Err(error("markdownPreviewChanged"));
        }
        Ok(bytes)
    }
}
