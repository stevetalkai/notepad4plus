// Source: fixed main de52d696 WorkspaceManager.swift:55–56 / WorkspaceFileIO.
// Batch's decimal 2 MB input cap is independent of folder search's 1 MB cap.
use super::{
    creation_paths,
    paths::{self, Node},
    search_read::verify_scope,
    search_scope::SearchScope,
};
use crate::files::{decode_file_bytes, FileError};
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    sync::atomic::{AtomicBool, Ordering},
};

pub const MAX_BATCH_BYTES: u64 = 2_000_000;

pub struct BatchText {
    pub text: String,
    pub raw_sha256: String,
}

pub struct BatchBytes {
    pub bytes: Vec<u8>,
    pub raw_sha256: String,
}

pub fn read_batch_bytes(
    scope: &SearchScope,
    node: &Node,
    cancel: &AtomicBool,
) -> Result<BatchBytes, FileError> {
    read_bytes_with_hook(scope, node, cancel, || {})
}

pub fn check_cancel(cancel: &AtomicBool) -> Result<(), FileError> {
    if cancel.load(Ordering::Acquire) {
        Err(FileError::new("scriptCancelled", ""))
    } else {
        Ok(())
    }
}

pub fn read_batch_text(
    scope: &SearchScope,
    node: &Node,
    cancel: &AtomicBool,
) -> Result<BatchText, FileError> {
    read_with_hook(scope, node, cancel, || {})
}

pub fn read_with_hook(
    scope: &SearchScope,
    node: &Node,
    cancel: &AtomicBool,
    after_chunk: impl FnMut(),
) -> Result<BatchText, FileError> {
    let raw = read_bytes_with_hook(scope, node, cancel, after_chunk)?;
    check_cancel(cancel)?;
    let text = decode_file_bytes(&raw.bytes, None)?.text;
    check_cancel(cancel)?;
    Ok(BatchText {
        text,
        raw_sha256: raw.raw_sha256,
    })
}

fn read_bytes_with_hook(
    scope: &SearchScope,
    node: &Node,
    cancel: &AtomicBool,
    mut after_chunk: impl FnMut(),
) -> Result<BatchBytes, FileError> {
    check_cancel(cancel)?;
    verify_scope(scope)?;
    if node.is_directory
        || !node.relative.starts_with(&scope.relative_root)
        || !node.chain.starts_with(&scope.node.chain)
    {
        return Err(paths::changed());
    }
    let (mut file, before) = creation_paths::source(&scope.root, node)?;
    if before.len() > MAX_BATCH_BYTES {
        return Err(FileError::new("workspaceBatchFileTooLarge", ""));
    }
    // Shared decoding rejects NUL/binary content too; extensions are handled
    // here before decoding, matching main's DocumentPreviewCatalog read guard.
    if binary_extension(node) {
        return Err(FileError::new("binary", ""));
    }
    let mut bytes = Vec::with_capacity(before.len() as usize);
    let mut buffer = [0_u8; 16 * 1024];
    loop {
        check_cancel(cancel)?;
        let count = file.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        if bytes.len() as u64 + count as u64 > MAX_BATCH_BYTES {
            return Err(FileError::new("workspaceBatchFileTooLarge", ""));
        }
        bytes.extend_from_slice(&buffer[..count]);
        after_chunk();
        check_cancel(cancel)?;
    }
    creation_paths::require_source(&scope.root, node, &file, &before)?;
    if bytes.len() as u64 != before.len() {
        return Err(paths::changed());
    }
    verify_scope(scope)?;
    check_cancel(cancel)?;
    let raw_sha256 = format!("{:x}", Sha256::digest(&bytes));
    check_cancel(cancel)?;
    Ok(BatchBytes { bytes, raw_sha256 })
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
