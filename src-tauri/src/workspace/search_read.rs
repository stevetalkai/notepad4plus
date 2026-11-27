// Source: fixed main de52d696, WorkspaceFileIO.swift / WorkspaceFolderSearch.swift.
// Search has its own decimal 1 MB limit; authorized reads retain the existing
// workspace handle, identity checks, and shared document encoding detector.
use super::{
    paths::{self, Identity, Node},
    search_scope::SearchScope,
};
use crate::files::{decode_file_bytes, FileError};
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::OpenOptions;
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    sync::atomic::{AtomicBool, Ordering},
};

pub(super) const MAX_SEARCH_BYTES: u64 = 1_000_000;

#[derive(Debug)]
pub(super) struct SearchText {
    pub text: String,
    pub size_bytes: u64,
    pub raw_sha256: String,
}

#[derive(Debug)]
pub(super) struct SearchBytes {
    pub bytes: Vec<u8>,
    pub raw_sha256: String,
}

pub fn cancelled(cancel: &AtomicBool) -> Result<(), FileError> {
    if cancel.load(Ordering::Acquire) {
        Err(FileError::new(
            "workspaceSearchCancelled",
            "folder search cancelled",
        ))
    } else {
        Ok(())
    }
}

pub fn verify_scope(scope: &SearchScope) -> Result<(), FileError> {
    paths::root_is_current(&scope.root_path, scope.root_identity)?;
    if Identity::of(&scope.root.dir_metadata()?) != scope.root_identity
        || scope.node.relative != scope.relative_root
    {
        return Err(paths::changed());
    }
    paths::open_directory(&scope.root, &scope.node)?;
    Ok(())
}

pub(super) fn read_search_file(
    scope: &SearchScope,
    node: &Node,
    cancel: &AtomicBool,
) -> Result<SearchText, FileError> {
    read_with_hook(scope, node, cancel, |_| {})
}

pub(super) fn read_search_bytes(
    scope: &SearchScope,
    node: &Node,
    cancel: &AtomicBool,
) -> Result<SearchBytes, FileError> {
    read_bytes_with_hook(scope, node, cancel, |_| {})
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ReadStage {
    BeforeOpen,
    AfterOpen,
    AfterChunk,
    BeforeVerify,
}

#[cfg(test)]
pub(super) fn read_search_file_with_hook(
    scope: &SearchScope,
    node: &Node,
    cancel: &AtomicBool,
    hook: impl FnMut(ReadStage),
) -> Result<SearchText, FileError> {
    read_with_hook(scope, node, cancel, hook)
}

fn read_with_hook(
    scope: &SearchScope,
    node: &Node,
    cancel: &AtomicBool,
    hook: impl FnMut(ReadStage),
) -> Result<SearchText, FileError> {
    let raw = read_bytes_with_hook(scope, node, cancel, hook)?;
    cancelled(cancel)?;
    let decoded = decode_file_bytes(&raw.bytes, None)?;
    cancelled(cancel)?;
    Ok(SearchText {
        text: decoded.text,
        size_bytes: raw.bytes.len() as u64,
        raw_sha256: raw.raw_sha256,
    })
}

fn read_bytes_with_hook(
    scope: &SearchScope,
    node: &Node,
    cancel: &AtomicBool,
    mut hook: impl FnMut(ReadStage),
) -> Result<SearchBytes, FileError> {
    cancelled(cancel)?;
    verify_scope(scope)?;
    if node.is_directory
        || !node.relative.starts_with(&scope.relative_root)
        || !node.chain.starts_with(&scope.node.chain)
        || paths::file_node(&scope.root, &node.relative)? != *node
    {
        return Err(paths::changed());
    }
    let (last, parents) = node.chain.split_last().ok_or_else(paths::changed)?;
    let parent_node = Node {
        relative: node.relative.parent().ok_or_else(paths::changed)?.into(),
        chain: parents.to_vec(),
        is_directory: true,
    };
    let parent = paths::open_directory(&scope.root, &parent_node)?;
    let initial = paths::file_stamp(&scope.root, node)?;
    if initial.len() > MAX_SEARCH_BYTES {
        return Err(too_large(node));
    }
    if binary_extension(node) {
        return Err(FileError::new("binary", "known binary extension"));
    }
    hook(ReadStage::BeforeOpen);
    cancelled(cancel)?;
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    #[cfg(unix)]
    {
        use cap_std::fs::OpenOptionsExt;
        // A regular file replaced by a FIFO must not block the search worker.
        options.custom_flags(libc::O_NONBLOCK);
    }
    let mut file = parent.open_with(&last.0, &options)?;
    let before = file.metadata()?;
    paths::reject_link(&before)?;
    if !before.is_file()
        || Identity::of(&before) != last.1
        || !paths::same_contents_metadata(&initial, &before)
    {
        return Err(paths::changed());
    }
    if before.len() > MAX_SEARCH_BYTES {
        return Err(too_large(node));
    }
    hook(ReadStage::AfterOpen);
    cancelled(cancel)?;
    let mut bytes = Vec::with_capacity(before.len() as usize);
    {
        let mut bounded = (&mut file).take(MAX_SEARCH_BYTES + 1);
        let mut buffer = [0; 16 * 1024];
        loop {
            cancelled(cancel)?;
            let length = bounded.read(&mut buffer)?;
            if length == 0 {
                break;
            }
            bytes.extend_from_slice(&buffer[..length]);
            hook(ReadStage::AfterChunk);
            cancelled(cancel)?;
            if bytes.len() as u64 > MAX_SEARCH_BYTES {
                return Err(too_large(node));
            }
        }
    }
    hook(ReadStage::BeforeVerify);
    cancelled(cancel)?;
    let after = file.metadata()?;
    let current = paths::file_stamp(&scope.root, node)?;
    if !paths::same_contents_metadata(&before, &after)
        || !paths::same_contents_metadata(&after, &current)
        || bytes.len() as u64 != after.len()
        || paths::file_node(&scope.root, &node.relative)? != *node
    {
        return Err(paths::changed());
    }
    verify_scope(scope)?;
    cancelled(cancel)?;
    // A replacement plan must compare the exact original bytes, including BOM
    // and encoding, from this checked read rather than a second path-based read.
    let raw_sha256 = format!("{:x}", Sha256::digest(&bytes));
    cancelled(cancel)?;
    Ok(SearchBytes { bytes, raw_sha256 })
}

fn too_large(node: &Node) -> FileError {
    FileError::new("tooLarge", node.relative.to_string_lossy())
}

fn binary_extension(node: &Node) -> bool {
    let extension = node
        .relative
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    matches!(
        extension.as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "bmp"
            | "tiff"
            | "tif"
            | "webp"
            | "ico"
            | "icns"
            | "pdf"
            | "doc"
            | "xls"
            | "ppt"
            | "docx"
            | "xlsx"
            | "pptx"
            | "zip"
            | "gz"
            | "tar"
            | "bz2"
            | "7z"
            | "rar"
            | "dmg"
            | "iso"
            | "mp3"
            | "mp4"
            | "mov"
            | "avi"
            | "mkv"
            | "wav"
            | "aac"
            | "flac"
            | "exe"
            | "dll"
            | "dylib"
            | "so"
            | "o"
            | "a"
            | "class"
            | "jar"
            | "sqlite"
            | "db"
            | "woff"
            | "woff2"
            | "ttf"
            | "otf"
            | "eot"
    )
}

#[cfg(test)]
#[path = "search_read_digest_tests.rs"]
mod digest_tests;
