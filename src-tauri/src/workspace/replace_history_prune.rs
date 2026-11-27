// Cleanup uses only verified UUID manifests and their registered backup files.
// No recursion, ambient removal, display-path reconstruction or link traversal.
use super::{
    paths::{self, Identity, Node},
    rename_paths,
    replace_backup_manifest::stream_regular,
    replace_backup_store::{corrupt, PreparedReplaceRun, ReplaceBackupStore},
    replace_history_cleanup_state::{CleanupFile, CleanupIntent, CleanupState},
    replace_history_list::safe_warning,
    replace_history_models::ReplaceHistoryPrune,
    replace_native_path::StoredNode,
    replace_write_platform::remove_temporary,
    search_read::{cancelled, verify_scope},
    search_scope::SearchScope,
};
use crate::files::{FileError, MAX_FILE_BYTES};
use cap_std::fs::{Dir, File};
use std::{collections::HashSet, ffi::OsStr, sync::atomic::AtomicBool};

impl ReplaceBackupStore {
    pub(super) fn prune_history(
        &self,
        scope: &SearchScope,
        cancel: &AtomicBool,
        now_millis: u64,
    ) -> Result<ReplaceHistoryPrune, FileError> {
        self.cleanup_history(scope, cancel, Some(now_millis))
    }

    pub fn clear_history(
        &self,
        scope: &SearchScope,
        cancel: &AtomicBool,
    ) -> Result<ReplaceHistoryPrune, FileError> {
        self.cleanup_history(scope, cancel, None)
    }

    fn cleanup_history(
        &self,
        scope: &SearchScope,
        cancel: &AtomicBool,
        retention: Option<u64>,
    ) -> Result<ReplaceHistoryPrune, FileError> {
        let (completed, warnings, blocked) = self.recover_cleanup_markers(scope, cancel)?;
        let mut output = ReplaceHistoryPrune {
            workspace_id: scope.workspace_id.clone(),
            pruned_runs: completed,
            warnings,
        };
        let Some((_, _, ids)) = self.history_entries(scope, cancel)? else {
            return Ok(output);
        };
        let mut records = vec![];
        for id in ids {
            cancelled(cancel)?;
            if blocked.contains(&id) {
                continue;
            }
            match self.load_run(scope, &id, cancel) {
                Ok(run) => {
                    if run.record.finished {
                        records.push((
                            run.record.created_at_millis,
                            run.record.id.clone(),
                            if run.record.cleanup_intent.is_some() {
                                Some(0)
                            } else {
                                super::replace_backup_models::history_expiry(&run.record)
                            },
                        ));
                    }
                }
                Err(error)
                    if matches!(
                        error.code,
                        "workspaceReplaceHistoryRoot" | "workspaceReplaceBusy"
                    ) => {}
                Err(error) if error.code == "workspaceSearchCancelled" => return Err(error),
                Err(error) => output.warnings.push(safe_warning(&id, error.code)),
            }
        }
        records.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
        for (rank, (_, id, expires)) in records.into_iter().enumerate() {
            cancelled(cancel)?;
            if retention.is_some_and(|now| expires.is_none_or(|expires| expires > now) && rank < 10)
            {
                continue;
            }
            match self.load_run(scope, &id, cancel) {
                Ok(mut run) => match delete_run(&mut run, scope, cancel, || {}) {
                    Ok(()) => output.pruned_runs += 1,
                    Err(error) if error.code == "workspaceSearchCancelled" => return Err(error),
                    Err(error) => output.warnings.push(safe_warning(&id, error.code)),
                },
                Err(error)
                    if matches!(
                        error.code,
                        "workspaceReplaceHistoryRoot" | "workspaceReplaceBusy"
                    ) => {}
                Err(error) if error.code == "workspaceSearchCancelled" => return Err(error),
                Err(error) => output.warnings.push(safe_warning(&id, error.code)),
            }
        }
        verify_scope(scope)?;
        Ok(output)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum CleanupStage {
    AfterIntent,
    AfterHash(usize),
    AfterOpen(usize),
    BeforeUnlink(usize),
    AfterUnlink(usize),
    AfterProgress(usize),
    AfterFilesDirectoryRemoved,
}

pub(super) fn delete_run(
    run: &mut PreparedReplaceRun,
    scope: &SearchScope,
    cancel: &AtomicBool,
    before_delete: impl FnOnce(),
) -> Result<(), FileError> {
    delete_with_hook(run, scope, cancel, before_delete, |_| Ok(()))
}

pub(super) fn delete_with_hook(
    run: &mut PreparedReplaceRun,
    scope: &SearchScope,
    cancel: &AtomicBool,
    before_delete: impl FnOnce(),
    mut hook: impl FnMut(CleanupStage) -> Result<(), FileError>,
) -> Result<(), FileError> {
    if run.record.cleanup_intent.is_none() {
        let intent = initial_intent(run, cancel)?;
        before_delete();
        cancelled(cancel)?;
        validate_tree(run, &intent, cancel)?;
        let mut next = run.record.clone();
        next.cleanup_intent = Some(intent);
        run.persist_record(next)?;
        hook(CleanupStage::AfterIntent)?;
    } else {
        before_delete();
    }
    cancelled(cancel)?;
    verify_scope(scope)?;
    validate_tree(run, run.record.cleanup_intent.as_ref().unwrap(), cancel)?;
    let count = run.record.cleanup_intent.as_ref().unwrap().files.len();
    for index in 0..count {
        cancelled(cancel)?;
        let item = run.record.cleanup_intent.as_ref().unwrap().files[index].clone();
        if item.state == CleanupState::Removed {
            continue;
        }
        if item.state == CleanupState::Pending {
            let mut next = run.record.clone();
            next.cleanup_intent.as_mut().unwrap().files[index].state = CleanupState::Removing;
            run.persist_record(next)?;
        }
        cancelled(cancel)?;
        if present_file(run, &item)? {
            delete_file(run, scope, &item, cancel, index, &mut hook)?;
        }
        hook(CleanupStage::AfterUnlink(index))?;
        cancelled(cancel)?;
        let mut next = run.record.clone();
        next.cleanup_intent.as_mut().unwrap().files[index].state = CleanupState::Removed;
        run.persist_record(next)?;
        hook(CleanupStage::AfterProgress(index))?;
    }
    cancelled(cancel)?;
    let intent = run.record.cleanup_intent.as_ref().unwrap().clone();
    if intent.directory_state == CleanupState::Pending {
        let mut next = run.record.clone();
        next.cleanup_intent.as_mut().unwrap().directory_state = CleanupState::Removing;
        run.persist_record(next)?;
    }
    cancelled(cancel)?;
    let directory_node = intent.files_directory.to_node()?;
    if present_directory(run, &directory_node)? {
        remove_directory(run, scope, &directory_node)?;
    }
    hook(CleanupStage::AfterFilesDirectoryRemoved)?;
    cancelled(cancel)?;
    if run.record.cleanup_intent.as_ref().unwrap().directory_state != CleanupState::Removed {
        let mut next = run.record.clone();
        next.cleanup_intent.as_mut().unwrap().directory_state = CleanupState::Removed;
        run.persist_record(next)?;
    }
    cancelled(cancel)?;
    checked_entries(
        &run.verify_location()?,
        &HashSet::from(["manifest.json".into()]),
        cancel,
    )?;
    super::replace_history_cleanup_marker::finish_run_cleanup(run, scope, cancel)
}

fn initial_intent(
    run: &PreparedReplaceRun,
    cancel: &AtomicBool,
) -> Result<CleanupIntent, FileError> {
    let files_directory = super::replace_history_cleanup_state::saved_files_node(&run.record)?;
    if paths::resolve_node(&run.store, &files_directory.relative)? != files_directory {
        return Err(corrupt("backup files directory changed"));
    }
    let mut files = vec![];
    for file in &run.record.files {
        if let Some(node) = &file.backup_node {
            files.push(CleanupFile {
                id: file.id.clone(),
                node: node.clone(),
                sha256: file.backup_sha256.clone(),
                limit_bytes: super::replace_backup_models::original_byte_limit(&run.record),
                state: CleanupState::Pending,
            });
        }
    }
    if let Some(node) = &run.record.replacement_node {
        files.push(CleanupFile {
            id: "replacement".into(),
            node: node.clone(),
            sha256: run.record.replacement_sha256.clone(),
            limit_bytes: MAX_FILE_BYTES,
            state: CleanupState::Pending,
        });
    }
    if let Some(report) = &run.record.batch_report {
        files.push(CleanupFile {
            id: "report".into(),
            node: report.node.clone(),
            sha256: report.sha256.clone(),
            limit_bytes: report.size_bytes,
            state: CleanupState::Pending,
        });
    }
    let intent = CleanupIntent {
        files_directory: StoredNode::from_node(&files_directory),
        directory_state: CleanupState::Pending,
        files,
    };
    validate_tree(run, &intent, cancel)?;
    Ok(intent)
}

fn validate_tree(
    run: &PreparedReplaceRun,
    intent: &CleanupIntent,
    cancel: &AtomicBool,
) -> Result<(), FileError> {
    let directory = run.verify_location()?;
    let files_node = intent.files_directory.to_node()?;
    let has_directory = present_directory(run, &files_node)?;
    if !has_directory && intent.directory_state == CleanupState::Pending {
        return Err(corrupt("unapproved missing backup directory"));
    }
    if !has_directory
        && intent
            .files
            .iter()
            .any(|item| item.state != CleanupState::Removed)
    {
        return Err(corrupt("backup directory disappeared before file progress"));
    }
    let mut expected_files = HashSet::new();
    let mut expected_run = HashSet::from(["manifest.json".into()]);
    if has_directory {
        expected_run.insert("files".into());
    }
    for item in &intent.files {
        cancelled(cancel)?;
        let node = item.node.to_node()?;
        let present = if node.relative.starts_with(&files_node.relative) && !has_directory {
            false
        } else {
            present_file(run, item)?
        };
        if !present && item.state == CleanupState::Pending {
            return Err(corrupt("unapproved missing backup file"));
        }
        if present && item.state == CleanupState::Removed {
            return Err(corrupt("removed backup name was recreated"));
        }
        if present {
            verify_file(run, item, cancel)?;
            let name = node.chain.last().unwrap().0.clone();
            if node.relative.starts_with(&files_node.relative) {
                expected_files.insert(name);
            } else {
                expected_run.insert(name);
            }
        }
    }
    if has_directory {
        checked_entries(
            &paths::open_directory(&run.store, &files_node)?,
            &expected_files,
            cancel,
        )?;
    }
    checked_entries(&directory, &expected_run, cancel)?;
    Ok(())
}

fn checked_entries(
    directory: &Dir,
    expected: &HashSet<std::ffi::OsString>,
    cancel: &AtomicBool,
) -> Result<(), FileError> {
    let mut seen = HashSet::new();
    for entry in directory.entries()? {
        cancelled(cancel)?;
        let name = entry?.file_name();
        if !expected.contains(&name) || !seen.insert(name) {
            return Err(corrupt("unregistered backup entry; preserved"));
        }
    }
    if &seen != expected {
        return Err(corrupt("registered backup entry missing; preserved"));
    }
    Ok(())
}

fn present_file(run: &PreparedReplaceRun, item: &CleanupFile) -> Result<bool, FileError> {
    let node = item.node.to_node()?;
    let parent = paths::open_directory(&run.store, &parent_node(&node)?)?;
    match parent.symlink_metadata(&node.chain.last().unwrap().0) {
        Ok(_) => {
            if paths::file_node(&run.store, &node.relative)? != node {
                return Err(corrupt("cleanup backup identity changed"));
            }
            Ok(true)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

fn present_directory(run: &PreparedReplaceRun, node: &Node) -> Result<bool, FileError> {
    let parent = paths::open_directory(&run.store, &parent_node(node)?)?;
    match parent.symlink_metadata(&node.chain.last().unwrap().0) {
        Ok(_) => {
            if paths::resolve_node(&run.store, &node.relative)? != *node {
                return Err(corrupt("cleanup directory identity changed"));
            }
            Ok(true)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

fn verify_file(
    run: &PreparedReplaceRun,
    item: &CleanupFile,
    cancel: &AtomicBool,
) -> Result<(), FileError> {
    let node = item.node.to_node()?;
    let parent = paths::open_directory(&run.store, &parent_node(&node)?)?;
    let (digest, metadata) = stream_regular(
        &parent,
        &node.chain.last().unwrap().0,
        item.limit_bytes,
        Some(cancel),
        |_| {},
    )?;
    if digest != item.sha256
        || node.chain.last().map(|item| item.1) != Some(Identity::of(&metadata))
    {
        return Err(corrupt("cleanup backup bytes changed"));
    }
    Ok(())
}

fn delete_file(
    run: &PreparedReplaceRun,
    scope: &SearchScope,
    item: &CleanupFile,
    cancel: &AtomicBool,
    index: usize,
    hook: &mut impl FnMut(CleanupStage) -> Result<(), FileError>,
) -> Result<(), FileError> {
    cancelled(cancel)?;
    run.verify_location()?;
    let node = item.node.to_node()?;
    let parent = paths::open_directory(&run.store, &parent_node(&node)?)?;
    let name = &node.chain.last().unwrap().0;
    let (digest, metadata) = stream_regular(&parent, name, item.limit_bytes, Some(cancel), |_| {})?;
    if digest != item.sha256
        || node.chain.last().map(|item| item.1) != Some(Identity::of(&metadata))
    {
        return Err(corrupt("backup changed before cleanup"));
    }
    hook(CleanupStage::AfterHash(index))?;
    let (source, opened) = rename_paths::source(&parent, &node)?;
    if !paths::same_contents_metadata(&metadata, &opened) {
        return Err(corrupt("hashed backup changed before reopening"));
    }
    hook(CleanupStage::AfterOpen(index))?;
    verify_owned(run, scope, &parent, &node, &source)?;
    hook(CleanupStage::BeforeUnlink(index))?;
    cancelled(cancel)?;
    verify_owned(run, scope, &parent, &node, &source)?;
    if !paths::same_contents_metadata(&metadata, &source.metadata()?)
        || !paths::same_contents_metadata(&metadata, &parent.symlink_metadata(name)?)
    {
        return Err(corrupt("hashed backup changed before unlink"));
    }
    remove_temporary(&parent, &source, name).map_err(|_| corrupt("backup removal failed"))?;
    drop(source);
    Ok(())
}

pub(super) fn parent_node(node: &Node) -> Result<Node, FileError> {
    Ok(Node {
        relative: node
            .relative
            .parent()
            .ok_or_else(|| corrupt("cleanup parent missing"))?
            .to_owned(),
        chain: node.chain[..node
            .chain
            .len()
            .checked_sub(1)
            .ok_or_else(|| corrupt("cleanup identity missing"))?]
            .to_vec(),
        is_directory: true,
    })
}

fn verify_owned(
    run: &PreparedReplaceRun,
    scope: &SearchScope,
    parent: &Dir,
    node: &Node,
    source: &File,
) -> Result<(), FileError> {
    verify_scope(scope)?;
    run.verify_location()?;
    if paths::resolve_node(&run.store, &node.relative)? != *node {
        return Err(corrupt("cleanup node changed"));
    }
    rename_paths::at_destination(
        parent,
        &node.chain.last().unwrap().0,
        source,
        node.is_directory,
    )?;
    Ok(())
}

fn remove_directory(
    run: &PreparedReplaceRun,
    scope: &SearchScope,
    node: &Node,
) -> Result<(), FileError> {
    let child = paths::open_directory(&run.store, node)?;
    if child.entries()?.next().transpose()?.is_some() {
        return Err(corrupt("backup directory is not empty"));
    }
    drop(child);
    let parent = paths::open_directory(&run.store, &parent_node(node)?)?;
    let (source, _) = rename_paths::source(&parent, node)?;
    verify_owned(run, scope, &parent, node, &source)?;
    remove_empty_directory(&parent, &source, &node.chain.last().unwrap().0)
        .map_err(|_| corrupt("backup directory removal failed"))?;
    Ok(())
}

pub(super) fn remove_empty_directory(
    parent: &Dir,
    source: &File,
    name: &OsStr,
) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::{
            ffi::CString,
            os::{fd::AsRawFd, unix::ffi::OsStrExt},
        };
        let _ = source;
        let name = CString::new(name.as_bytes())
            .map_err(|_| std::io::Error::from(std::io::ErrorKind::InvalidInput))?;
        // SAFETY: checked single component and live parent. Unix still has a
        // final name-check/unlinkat window; this is not a conditional inode delete.
        if unsafe { libc::unlinkat(parent.as_raw_fd(), name.as_ptr(), libc::AT_REMOVEDIR) } == 0 {
            Ok(())
        } else {
            Err(std::io::Error::last_os_error())
        }
    }
    #[cfg(windows)]
    {
        remove_temporary(parent, source, name)
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (parent, source, name);
        Err(std::io::Error::from(std::io::ErrorKind::Unsupported))
    }
}
