use super::paths::{self, Identity, Node};
use crate::files::FileError;
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, Metadata, OpenOptions};
use sha2::{Digest, Sha256};
use std::{
    ffi::{OsStr, OsString},
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
};

pub(super) const COPY_BUFFER_BYTES: usize = 64 * 1024;

pub(super) enum Names {
    Untitled,
    Copy {
        stem: OsString,
        extension: Option<OsString>,
    },
}

impl Names {
    pub fn copied(path: &Path) -> Result<Self, FileError> {
        let name = path.file_name().ok_or_else(paths::changed)?;
        let extension = path.extension().filter(|value| !value.is_empty());
        // Never reconstruct a native basename from a lossy display string.
        let stem = if extension.is_some() {
            path.file_stem().unwrap_or(name)
        } else {
            name
        };
        Ok(Self::Copy {
            stem: stem.into(),
            extension: extension.map(Into::into),
        })
    }

    fn candidate(&self, counter: u64) -> OsString {
        let mut name = match self {
            Self::Untitled => OsString::from("Untitled"),
            Self::Copy { stem, .. } => {
                let mut value = stem.clone();
                value.push(" copy");
                value
            }
        };
        if counter > 1 {
            name.push(format!(" {counter}"));
        }
        if let Self::Copy {
            extension: Some(extension),
            ..
        } = self
        {
            name.push(".");
            name.push(extension);
        }
        name
    }
}

pub(super) fn directory(root: &Dir, node: &Node) -> Result<Dir, FileError> {
    if !node.is_directory {
        return Err(FileError::new("workspaceNode", "directory required"));
    }
    if !node.relative.as_os_str().is_empty() && paths::resolve_node(root, &node.relative)? != *node
    {
        return Err(paths::changed());
    }
    paths::open_directory(root, node)
}

pub fn source(root: &Dir, node: &Node) -> Result<(File, Metadata), FileError> {
    if paths::file_node(root, &node.relative)? != *node {
        return Err(paths::changed());
    }
    let (last, ancestors) = node.chain.split_last().ok_or_else(paths::changed)?;
    let parent_node = Node {
        relative: node.relative.parent().ok_or_else(paths::changed)?.into(),
        chain: ancestors.to_vec(),
        is_directory: true,
    };
    let parent = directory(root, &parent_node)?;
    let before = paths::file_stamp(root, node)?;
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    #[cfg(unix)]
    {
        use cap_std::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK);
    }
    let file = parent.open_with(&last.0, &options)?;
    let opened = file.metadata()?;
    paths::reject_link(&opened)?;
    if !opened.is_file() || !paths::same_contents_metadata(&before, &opened) {
        return Err(paths::changed());
    }
    Ok((file, opened))
}

pub(super) fn create(parent: &Dir, names: &Names) -> Result<(OsString, File), FileError> {
    let mut options = OpenOptions::new();
    options
        .read(true)
        .write(true)
        .create_new(true)
        .follow(FollowSymlinks::No);
    let mut counter = 1_u64;
    loop {
        let name = names.candidate(counter);
        // Directory collisions can report PermissionDenied rather than AlreadyExists on Windows.
        match parent.symlink_metadata(&name) {
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                match parent.open_with(&name, &options) {
                    Ok(file) => return Ok((name, file)),
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
                    Err(error) => {
                        if parent.symlink_metadata(&name).is_err() {
                            return Err(error.into());
                        }
                    }
                }
            }
            Err(error) => return Err(error.into()),
        }
        counter = counter
            .checked_add(1)
            .ok_or_else(|| FileError::new("io", "candidate names exhausted"))?;
    }
}

/// Read exactly the captured length and reject either shrinkage or growth, without a text-size cap.
pub fn stream(
    input: &mut File,
    mut output: Option<&mut File>,
    expected: u64,
) -> Result<[u8; 32], FileError> {
    input.seek(SeekFrom::Start(0))?;
    let mut digest = Sha256::new();
    let mut buffer = [0_u8; COPY_BUFFER_BYTES];
    let mut remaining = expected;
    while remaining > 0 {
        let length = remaining.min(buffer.len() as u64) as usize;
        let read = input.read(&mut buffer[..length])?;
        if read == 0 {
            return Err(paths::changed());
        }
        if let Some(file) = &mut output {
            file.write_all(&buffer[..read])?;
        }
        digest.update(&buffer[..read]);
        remaining -= read as u64;
    }
    if input.read(&mut buffer[..1])? != 0 {
        return Err(paths::changed());
    }
    Ok(digest.finalize().into())
}

pub fn require_source(
    root: &Dir,
    node: &Node,
    file: &File,
    before: &Metadata,
) -> Result<(), FileError> {
    if paths::file_node(root, &node.relative)? != *node
        || !paths::same_contents_metadata(before, &file.metadata()?)
        || !paths::same_contents_metadata(before, &paths::file_stamp(root, node)?)
    {
        return Err(paths::changed());
    }
    Ok(())
}

pub fn require_destination(
    parent: &Dir,
    name: &OsStr,
    file: &File,
    identity: Identity,
    length: u64,
) -> Result<(), FileError> {
    let opened = file.metadata()?;
    let current = parent.symlink_metadata(name)?;
    paths::reject_link(&current)?;
    if !opened.is_file()
        || !current.is_file()
        || Identity::of(&opened) != identity
        || opened.len() != length
        || !paths::same_contents_metadata(&opened, &current)
    {
        return Err(paths::changed());
    }
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::ffi::{OsStrExt, OsStringExt};

    #[test]
    fn copy_candidates_preserve_non_utf8_bytes_and_the_last_extension_without_io() {
        for byte in [0xfe, 0xff] {
            let mut basename = b"name".to_vec();
            basename.push(byte);
            basename.extend_from_slice(b".tar.gz");
            let name = OsString::from_vec(basename);
            let names = Names::copied(Path::new(&name)).unwrap();
            for counter in [1, 2] {
                let mut expected = b"name".to_vec();
                expected.push(byte);
                expected.extend_from_slice(b".tar copy");
                if counter == 2 {
                    expected.extend_from_slice(b" 2");
                }
                expected.extend_from_slice(b".gz");
                assert_eq!(names.candidate(counter).as_bytes(), expected);
            }
        }
        let name = OsString::from_vec(b"plain\xff".to_vec());
        assert_eq!(
            Names::copied(Path::new(&name))
                .unwrap()
                .candidate(1)
                .as_bytes(),
            b"plain\xff copy"
        );
    }
}
