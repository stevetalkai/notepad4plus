use super::{
    creation_paths,
    paths::{self, Identity, Node},
    rename_names, rename_paths, rename_platform,
    session::Workspace,
    tree::WorkspaceEntry,
    WorkspaceSessions,
};
use crate::files::{disk_state::DiskState, FileError, FileSessions};
use cap_std::fs::{Dir, File};
use serde::Serialize;
use std::{
    ffi::{OsStr, OsString},
    io,
    path::Path,
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamedDocument {
    pub id: String,
    pub old_path: String,
    pub path: String,
    pub name: String,
    pub version: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameResult {
    pub workspace_id: String,
    pub parent_id: String,
    pub entry: WorkspaceEntry,
    pub nodes: Vec<WorkspaceEntry>,
    pub documents: Vec<RenamedDocument>,
    pub affected_document_ids: Vec<String>,
    pub unchanged: bool,
    pub confirmed: bool,
    pub warning: Option<FileError>,
}

fn moved_path(
    path: &Path,
    source: &Path,
    destination: &Path,
    directory: bool,
) -> Option<std::path::PathBuf> {
    let tail = path.strip_prefix(source).ok()?;
    (directory || tail.as_os_str().is_empty()).then(|| {
        if tail.as_os_str().is_empty() {
            destination.to_owned()
        } else {
            destination.join(tail)
        }
    })
}

fn operation_error(error: io::Error) -> FileError {
    let code = if error.kind() == io::ErrorKind::AlreadyExists {
        "workspaceNameExists"
    } else if rename_platform::unsupported(&error) {
        "workspaceRenameUnsupported"
    } else {
        "io"
    };
    FileError::new(code, error.to_string())
}

fn incomplete(error: FileError) -> FileError {
    FileError::new(
        "workspaceRenameIncomplete",
        format!(
            "a disk move occurred, but its result could not be fully confirmed: {}: {}",
            error.code, error.detail
        ),
    )
}

/// Only a proven alias of this same entry may use the two exclusive moves. A real
/// filename collision never enters this branch, including a distinct hard link.
pub(super) fn move_name_with(
    parent: &Dir,
    source: &File,
    node: &Node,
    name: &OsStr,
    alias: bool,
    mut exclusive: impl FnMut(&Dir, &File, &OsStr, &OsStr) -> io::Result<()>,
) -> Result<(OsString, Option<FileError>), FileError> {
    let old = &node.chain.last().ok_or_else(paths::changed)?.0;
    match exclusive(parent, source, old, name) {
        Ok(()) => return Ok((name.into(), None)),
        Err(error) => {
            // Some remote filesystems can perform the rename and still return an error.
            if rename_paths::at_destination(parent, name, source, node.is_directory).is_ok()
                && !rename_paths::exact_name(parent, old)?
            {
                return Ok((name.into(), Some(operation_error(error))));
            }
            if error.kind() != io::ErrorKind::AlreadyExists || !alias {
                return Err(operation_error(error));
            }
        }
    }
    // Recheck the alias after the failed API call. This is never a replace-existing fallback.
    let identity = Identity::of(&source.metadata()?);
    if !rename_paths::destination_alias(parent, name, identity)? {
        return Err(paths::changed());
    }
    let temporary = loop {
        let candidate: OsString = format!(".notepad-rename-{}", uuid::Uuid::new_v4()).into();
        match exclusive(parent, source, old, &candidate) {
            Ok(()) => break candidate,
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(operation_error(error)),
        }
    };
    #[cfg(test)]
    super::rename_test_hooks::run(
        super::rename_test_hooks::Stage::BetweenCaseMoves,
        Path::new(&temporary),
    );
    // Never roll back by path: another program may have taken either name meanwhile.
    if let Err(error) = rename_paths::at_destination(parent, &temporary, source, node.is_directory)
    {
        return Ok((temporary, Some(error)));
    }
    match exclusive(parent, source, &temporary, name) {
        Ok(()) => Ok((name.into(), None)),
        Err(error) => {
            if rename_paths::at_destination(parent, name, source, node.is_directory).is_ok()
                && !rename_paths::exact_name(parent, &temporary)?
            {
                Ok((name.into(), Some(operation_error(error))))
            } else {
                Ok((temporary, Some(operation_error(error))))
            }
        }
    }
}

fn confirmed_destination(
    workspace: &Workspace,
    parent_node: &Node,
    parent: &Dir,
    source: &File,
    name: &OsStr,
    directory: bool,
) -> Result<(), FileError> {
    // A valid destination under an old detached handle is NOT a safe absolute path.
    paths::root_is_current(&workspace.path, workspace.identity)?;
    let current_parent = creation_paths::directory(&workspace.root, parent_node)?;
    if Identity::of(&parent.dir_metadata()?) != Identity::of(&current_parent.dir_metadata()?) {
        return Err(paths::changed());
    }
    rename_paths::at_destination(&current_parent, name, source, directory)
}

impl WorkspaceSessions {
    pub(crate) fn rename_node(
        &self,
        files: &FileSessions,
        disk: &DiskState,
        workspace_id: &str,
        node_id: &str,
        new_name: &str,
    ) -> Result<RenameResult, FileError> {
        let name = rename_names::validated(new_name)?;
        // Consistent with workspace open: workspace -> FileSessions -> DiskState. This also
        // serializes manual/automatic saving with the move, without holding any UI dialog.
        let mut session = self.lock()?;
        let workspace = Self::matching(&mut session, workspace_id)?;
        let node = workspace
            .nodes
            .get(node_id)
            .cloned()
            .ok_or_else(|| FileError::new("workspaceNode", "registered node required"))?;
        if node.relative.as_os_str().is_empty() {
            return Err(FileError::new(
                "workspaceNode",
                "workspace root cannot be renamed",
            ));
        }
        let (parent_id, parent_node) = workspace.creation_parent(&node)?;
        let original_entry = workspace.rename_entry(node_id).ok_or_else(paths::changed)?;
        let mut records = files
            .0
            .lock()
            .map_err(|_| FileError::new("state", "file state unavailable"))?;
        paths::root_is_current(&workspace.path, workspace.identity)?;
        let parent = creation_paths::directory(&workspace.root, &parent_node)?;
        let (source, before) = rename_paths::source(&parent, &node)?;
        rename_paths::require_source(&workspace.root, &parent_node, &node, &source, &before)?;
        let source_path = workspace.path.join(&node.relative);
        let requested_path = source_path.with_file_name(&name);
        let mut affected: Vec<_> = records
            .iter()
            .filter_map(|(id, record)| {
                moved_path(
                    &record.path,
                    &source_path,
                    &requested_path,
                    node.is_directory,
                )
                .map(|_| id.clone())
            })
            .collect();
        affected.sort();
        let mut result = RenameResult {
            workspace_id: workspace_id.into(),
            parent_id: parent_id.clone(),
            entry: original_entry,
            nodes: vec![],
            documents: vec![],
            affected_document_ids: affected.clone(),
            unchanged: node.relative.file_name() == Some(name.as_os_str()),
            confirmed: true,
            warning: None,
        };
        if result.unchanged {
            return Ok(result);
        }
        if records
            .iter()
            .any(|(id, record)| !affected.contains(id) && record.path == requested_path)
        {
            return Err(FileError::new(
                "alreadyOpen",
                requested_path.to_string_lossy(),
            ));
        }
        let alias = rename_paths::destination_alias(&parent, &name, Identity::of(&before))?;
        let mut cache = disk
            .0
            .lock()
            .map_err(|_| FileError::new("state", "disk state unavailable"))?;
        #[cfg(test)]
        super::rename_test_hooks::run(super::rename_test_hooks::Stage::BeforeMove, &node.relative);
        paths::root_is_current(&workspace.path, workspace.identity)?;
        rename_paths::require_source(&workspace.root, &parent_node, &node, &source, &before)?;
        // Recheck the target for alias-only fallback; the OS exclusive call still protects
        // against a target appearing after this check. Unix cannot atomically compare the
        // source inode with renameat*: final validation detects that narrow external race.
        rename_paths::destination_alias(&parent, &name, Identity::of(&before))?;
        let (actual_name, move_warning) = move_name_with(
            &parent,
            &source,
            &node,
            &name,
            alias,
            rename_platform::exclusive,
        )?;
        for id in &affected {
            cache.forget(id);
        }
        #[cfg(test)]
        super::rename_test_hooks::run(
            super::rename_test_hooks::Stage::AfterMove,
            Path::new(&actual_name),
        );
        let validation = confirmed_destination(
            workspace,
            &parent_node,
            &parent,
            &source,
            &actual_name,
            node.is_directory,
        );
        if let Err(error) = validation {
            // Retain all body/baseline/encoding/version state. Do not bind it to an impostor
            // at either absolute path, and block saving until explicit Save As succeeds.
            for id in &affected {
                if let Some(record) = records.get_mut(id) {
                    record.path_uncertain = true;
                }
            }
            result.confirmed = false;
            result.warning = Some(incomplete(error));
            if let Some(index) = &workspace.index {
                index.rebuild();
            }
            return Ok(result);
        }
        let destination = source_path.with_file_name(&actual_name);
        for id in &affected {
            let record = records.get_mut(id).ok_or_else(paths::changed)?;
            let path = moved_path(&record.path, &source_path, &destination, node.is_directory)
                .ok_or_else(paths::changed)?;
            result.documents.push(RenamedDocument {
                id: id.clone(),
                old_path: record.path.to_string_lossy().into_owned(),
                path: path.to_string_lossy().into_owned(),
                name: path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                version: record.version.clone(),
            });
            record.path = path;
        }
        // Annotation bindings intentionally keep their old paths; explicit frontend migration
        // validates the bound document ID after applying the returned document metadata.
        result.nodes = workspace.renamed_nodes(&parent_id, &node, &actual_name);
        result.entry = workspace.rename_entry(node_id).ok_or_else(paths::changed)?;
        result.warning = move_warning.map(incomplete);
        if let Some(index) = &workspace.index {
            index.rebuild();
        }
        Ok(result)
    }
}
