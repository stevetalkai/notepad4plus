use super::{
    creation_paths,
    paths::{self, Identity, Node},
    replace_write_platform,
    search_read::{cancelled, verify_scope},
    search_scope::SearchScope,
};
use crate::files::{FileError, MAX_FILE_BYTES};
use cap_std::fs::{Dir, File, Metadata, Permissions};
use sha2::{Digest, Sha256};
use std::{
    ffi::{OsStr, OsString},
    io::{Read, Seek, SeekFrom, Write},
    sync::atomic::AtomicBool,
};

#[derive(Debug)]
pub struct ReplaceWriteSuccess {
    pub node: Node,
    pub raw_sha256: String,
}

#[derive(Debug)]
pub enum ReplaceWriteError {
    BeforeCommit(FileError),
    Uncertain(FileError),
}

/// `before_commit` persists intent before the directory entry is replaced. Its Node uses
/// the original target name/parent chain and the temporary file's new identity. The
/// callback never receives a temporary name or a reconstructed display path.
#[cfg(any(test, feature = "test-support"))]
pub(super) fn write_replacement(
    scope: &SearchScope,
    node: &Node,
    expected_sha256: &str,
    bytes: &[u8],
    cancel: &AtomicBool,
    before_commit: impl FnOnce(&Node, &str) -> Result<(), FileError>,
) -> Result<ReplaceWriteSuccess, ReplaceWriteError> {
    write_with_hook(
        scope,
        node,
        expected_sha256,
        bytes,
        cancel,
        before_commit,
        |_, _| {},
    )
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WriteStage {
    AfterTempCreate,
    AfterWriteChunk,
    BeforeCallback,
    AfterCallback,
    BeforeRename,
    AfterRename,
    AfterPostRead,
}

/// Restore the checked backup bytes without decoding or re-encoding them. The
/// current replacement can be up to 64 MiB; its verification uses the same
/// bounded raw-byte reader as replacement commits, not the search reader.
pub fn restore_original_bytes_with_hook(
    scope: &SearchScope,
    node: &Node,
    current_sha256: &str,
    original_bytes: &[u8],
    cancel: &AtomicBool,
    before_commit: impl FnOnce(&Node, &str) -> Result<(), FileError>,
    hook: impl FnMut(WriteStage, &OsStr),
) -> Result<ReplaceWriteSuccess, ReplaceWriteError> {
    write_with_hook(
        scope,
        node,
        current_sha256,
        original_bytes,
        cancel,
        before_commit,
        hook,
    )
}

pub fn verify_current_bytes(
    scope: &SearchScope,
    node: &Node,
    expected_sha256: &str,
    cancel: &AtomicBool,
) -> Result<(), FileError> {
    cancelled(cancel)?;
    require_node(scope, node)?;
    let (mut file, before) = creation_paths::source(&scope.root, node)?;
    verify_original(scope, node, &mut file, &before, expected_sha256, cancel)
}

pub fn write_with_hook(
    scope: &SearchScope,
    node: &Node,
    expected_sha256: &str,
    bytes: &[u8],
    cancel: &AtomicBool,
    before_commit: impl FnOnce(&Node, &str) -> Result<(), FileError>,
    mut hook: impl FnMut(WriteStage, &OsStr),
) -> Result<ReplaceWriteSuccess, ReplaceWriteError> {
    use ReplaceWriteError::{BeforeCommit, Uncertain};
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(BeforeCommit(FileError::new(
            "workspaceReplaceOutputTooLarge",
            "replacement exceeds 64 MiB",
        )));
    }
    let (parent, mut input, before, target) = (|| {
        cancelled(cancel)?;
        require_node(scope, node)?;
        let (last, ancestors) = node.chain.split_last().ok_or_else(paths::changed)?;
        let parent_node = Node {
            relative: node.relative.parent().ok_or_else(paths::changed)?.into(),
            chain: ancestors.to_vec(),
            is_directory: true,
        };
        let parent = creation_paths::directory(&scope.root, &parent_node)?;
        let (mut input, before) = creation_paths::source(&scope.root, node)?;
        if before.permissions().readonly() {
            return Err(FileError::new("readOnly", node.relative.to_string_lossy()));
        }
        verify_original(scope, node, &mut input, &before, expected_sha256, cancel)?;
        Ok((parent, input, before, last.0.clone()))
    })()
    .map_err(BeforeCommit)?;
    let (temporary, mut output) = create_temporary(&parent, cancel).map_err(BeforeCommit)?;
    let identity = match output.metadata() {
        Ok(metadata) => Identity::of(&metadata),
        // Without a captured identity there is no safe name-based cleanup.
        Err(error) => return Err(BeforeCommit(error.into())),
    };
    let output_sha256 = format!("{:x}", Sha256::digest(bytes));
    let mut new_node = node.clone();
    new_node
        .chain
        .last_mut()
        .ok_or_else(|| BeforeCommit(paths::changed()))?
        .1 = identity;
    let mut committed = false;
    let result = (|| {
        hook(WriteStage::AfterTempCreate, &temporary);
        cancelled(cancel).map_err(BeforeCommit)?;
        creation_paths::require_destination(&parent, &temporary, &output, identity, 0)
            .map_err(BeforeCommit)?;
        for chunk in bytes.chunks(creation_paths::COPY_BUFFER_BYTES) {
            cancelled(cancel).map_err(BeforeCommit)?;
            output
                .write_all(chunk)
                .map_err(|error| BeforeCommit(error.into()))?;
            hook(WriteStage::AfterWriteChunk, &temporary);
        }
        cancelled(cancel).map_err(BeforeCommit)?;
        output.flush().map_err(|error| BeforeCommit(error.into()))?;
        output
            .set_permissions(ordinary_permissions(&before))
            .map_err(|error| BeforeCommit(error.into()))?;
        output
            .sync_all()
            .map_err(|error| BeforeCommit(error.into()))?;
        verify_original(scope, node, &mut input, &before, expected_sha256, cancel)
            .map_err(BeforeCommit)?;
        verify_output(
            &parent,
            &temporary,
            &mut output,
            identity,
            bytes.len() as u64,
            &output_sha256,
            Some(cancel),
        )
        .map_err(BeforeCommit)?;
        hook(WriteStage::BeforeCallback, &temporary);
        cancelled(cancel).map_err(BeforeCommit)?;
        before_commit(&new_node, &output_sha256).map_err(BeforeCommit)?;
        hook(WriteStage::AfterCallback, &temporary);
        // A callback can take arbitrarily long. Its persisted intent does not authorize a
        // changed target, parent, root, or temporary; recheck all of them before rename.
        verify_original(scope, node, &mut input, &before, expected_sha256, cancel)
            .map_err(BeforeCommit)?;
        verify_output(
            &parent,
            &temporary,
            &mut output,
            identity,
            bytes.len() as u64,
            &output_sha256,
            Some(cancel),
        )
        .map_err(BeforeCommit)?;
        require_node(scope, node).map_err(BeforeCommit)?;
        cancelled(cancel).map_err(BeforeCommit)?;
        hook(WriteStage::BeforeRename, &temporary);
        cancelled(cancel).map_err(BeforeCommit)?;
        if let Err(error) =
            replace_write_platform::replace_existing(&parent, &output, &temporary, &target)
        {
            // Some file systems can report an error after an operation took effect. Only
            // report "not committed" when both original and owned temporary still verify.
            let unchanged = verify_original(
                scope,
                node,
                &mut input,
                &before,
                expected_sha256,
                &AtomicBool::new(false),
            )
            .is_ok()
                && creation_paths::require_destination(
                    &parent,
                    &temporary,
                    &output,
                    identity,
                    bytes.len() as u64,
                )
                .is_ok();
            return Err(if unchanged {
                BeforeCommit(error.into())
            } else {
                Uncertain(error.into())
            });
        }
        committed = true;
        hook(WriteStage::AfterRename, &temporary);
        // Cancellation after a successful rename cannot undo the write. Finish verification
        // without consulting cancel, or report an uncertain committed result.
        require_node(scope, &new_node).map_err(Uncertain)?;
        verify_output(
            &parent,
            &target,
            &mut output,
            identity,
            bytes.len() as u64,
            &output_sha256,
            None,
        )
        .map_err(Uncertain)?;
        hook(WriteStage::AfterPostRead, &temporary);
        require_node(scope, &new_node).map_err(Uncertain)?;
        // Re-read after the test boundary too: metadata alone is insufficient on file
        // systems whose timestamps have low resolution, including large UTF-8 output.
        verify_output(
            &parent,
            &target,
            &mut output,
            identity,
            bytes.len() as u64,
            &output_sha256,
            None,
        )
        .map_err(Uncertain)?;
        require_node(scope, &new_node).map_err(Uncertain)?;
        Ok(ReplaceWriteSuccess {
            node: new_node,
            raw_sha256: output_sha256,
        })
    })();
    if !committed {
        cleanup(&parent, &temporary, &output, identity);
    }
    result
}

fn require_node(scope: &SearchScope, node: &Node) -> Result<(), FileError> {
    verify_scope(scope)?;
    if node.is_directory
        || !node.relative.starts_with(&scope.relative_root)
        || !node.chain.starts_with(&scope.node.chain)
        || paths::file_node(&scope.root, &node.relative)? != *node
    {
        return Err(paths::changed());
    }
    Ok(())
}

fn verify_original(
    scope: &SearchScope,
    node: &Node,
    file: &mut File,
    before: &Metadata,
    expected: &str,
    cancel: &AtomicBool,
) -> Result<(), FileError> {
    cancelled(cancel)?;
    require_node(scope, node)?;
    creation_paths::require_source(&scope.root, node, file, before)?;
    let actual = digest_file(file, before.len(), Some(cancel))?;
    creation_paths::require_source(&scope.root, node, file, before)?;
    require_node(scope, node)?;
    cancelled(cancel)?;
    if actual != expected {
        return Err(FileError::new(
            "workspaceReplaceChanged",
            node.relative.to_string_lossy(),
        ));
    }
    Ok(())
}

fn verify_output(
    parent: &Dir,
    name: &OsStr,
    file: &mut File,
    identity: Identity,
    length: u64,
    expected: &str,
    cancel: Option<&AtomicBool>,
) -> Result<(), FileError> {
    creation_paths::require_destination(parent, name, file, identity, length)?;
    let before = file.metadata()?;
    let actual = digest_file(file, length, cancel)?;
    creation_paths::require_destination(parent, name, file, identity, length)?;
    if !paths::same_contents_metadata(&before, &file.metadata()?) || actual != expected {
        return Err(paths::changed());
    }
    Ok(())
}

/// Hash the exact raw length with a fixed buffer, including the EOF check. The search
/// reader has a 1 MB cap and must not be used to validate 64 MiB replacement output.
fn digest_file(
    file: &mut File,
    length: u64,
    cancel: Option<&AtomicBool>,
) -> Result<String, FileError> {
    if length > MAX_FILE_BYTES {
        return Err(FileError::new(
            "workspaceReplaceOutputTooLarge",
            "file exceeds 64 MiB",
        ));
    }
    file.seek(SeekFrom::Start(0))?;
    let mut remaining = length;
    let mut digest = Sha256::new();
    let mut buffer = [0_u8; creation_paths::COPY_BUFFER_BYTES];
    while remaining > 0 {
        if let Some(cancel) = cancel {
            cancelled(cancel)?;
        }
        let limit = remaining.min(buffer.len() as u64) as usize;
        let read = file.read(&mut buffer[..limit])?;
        if read == 0 {
            return Err(paths::changed());
        }
        digest.update(&buffer[..read]);
        remaining -= read as u64;
    }
    if let Some(cancel) = cancel {
        cancelled(cancel)?;
    }
    if file.read(&mut buffer[..1])? != 0 {
        return Err(paths::changed());
    }
    Ok(format!("{:x}", digest.finalize()))
}

fn create_temporary(parent: &Dir, cancel: &AtomicBool) -> Result<(OsString, File), FileError> {
    let options = replace_write_platform::temp_options();
    for _ in 0..8 {
        cancelled(cancel)?;
        let name = OsString::from(format!(".notepad-replace-{}.tmp", uuid::Uuid::new_v4()));
        match parent.open_with(&name, &options) {
            Ok(file) => return Ok((name, file)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error.into()),
        }
    }
    Err(FileError::new("io", "temporary name collisions"))
}

fn ordinary_permissions(before: &Metadata) -> Permissions {
    #[cfg(unix)]
    {
        use cap_std::fs::PermissionsExt;
        Permissions::from_mode(before.permissions().mode() & 0o777)
    }
    #[cfg(not(unix))]
    {
        before.permissions()
    }
}

fn cleanup(parent: &Dir, name: &OsStr, file: &File, identity: Identity) {
    let owned = (|| -> Result<bool, FileError> {
        let current = parent.symlink_metadata(name)?;
        let held = file.metadata()?;
        paths::reject_link(&current)?;
        Ok(current.is_file()
            && held.is_file()
            && Identity::of(&current) == identity
            && Identity::of(&held) == identity)
    })()
    .unwrap_or(false);
    if owned {
        // A hostile process can still change a Unix name between identity check and unlink.
        // Do not recursively clean, use a display path, or ever remove the committed target.
        let _ = replace_write_platform::remove_temporary(parent, file, name);
    }
}

#[cfg(test)]
#[path = "replace_write_tests.rs"]
mod tests;
