use super::{
    creation_paths,
    paths::{self, Identity},
    rename_paths,
    session::{Session, Workspace},
    trash_models::{TrashDocument, TrashPlan, TrashPreparation, TrashResult, PREPARATION_LIFETIME},
    trash_platform::{self, TrashReceipt},
    WorkspaceSessions,
};
use crate::files::{disk_state::DiskState, FileError, FileSessions};
use cap_std::fs::File;
use std::{collections::HashSet, path::Path, time::Instant};

fn affected(path: &Path, source: &Path, directory: bool) -> bool {
    path == source || (directory && path.starts_with(source))
}

fn expired() -> FileError {
    FileError::new(
        "workspaceTrashExpired",
        "trash preparation expired, was attempted, or does not match",
    )
}

fn incomplete(error: FileError) -> FileError {
    FileError::new(
        "workspaceTrashIncomplete",
        format!(
            "system trash result cannot be confirmed: {}: {}",
            error.code, error.detail
        ),
    )
}

fn validate(plan: &TrashPlan) -> Result<File, FileError> {
    paths::root_is_current(&plan.root_path, plan.root_identity)?;
    let parent = creation_paths::directory(&plan.root, &plan.parent_node)?;
    let (source, current) = rename_paths::source(&parent, &plan.node)?;
    if !paths::same_contents_metadata(&plan.before, &current) {
        return Err(paths::changed());
    }
    rename_paths::require_source(
        &plan.root,
        &plan.parent_node,
        &plan.node,
        &source,
        &plan.before,
    )?;
    Ok(source)
}

fn confirm(plan: &TrashPlan, source: &File, receipt: &TrashReceipt) -> Result<(), FileError> {
    // All desktop adapters accept a native path, not a condition on the source inode.
    // Keep that final-check-to-system-call race explicit; never roll back by path.
    paths::root_is_current(&plan.root_path, plan.root_identity)?;
    let parent = creation_paths::directory(&plan.root, &plan.parent_node)?;
    let name = &plan.node.chain.last().ok_or_else(paths::changed)?.0;
    match parent.symlink_metadata(name) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
        Ok(_) => return Err(paths::changed()),
    }
    if let Some(destination) = &receipt.destination {
        let parent =
            paths::open_absolute_directory(destination.parent().ok_or_else(paths::changed)?)?;
        let name = destination.file_name().ok_or_else(paths::changed)?;
        let metadata = parent.symlink_metadata(name)?;
        paths::reject_link(&metadata)?;
        if Identity::of(&metadata) != Identity::of(&source.metadata()?)
            || metadata.is_dir() != plan.node.is_directory
            || (!plan.node.is_directory && !metadata.is_file())
        {
            return Err(paths::changed());
        }
    }
    Ok(())
}

fn prune(workspace: &mut Workspace, plan: &TrashPlan) {
    let removed: Vec<_> = workspace
        .nodes
        .iter()
        .filter(|(_, node)| affected(&node.relative, &plan.node.relative, plan.node.is_directory))
        .map(|(id, node)| (id.clone(), node.relative.clone()))
        .collect();
    for (id, path) in removed {
        workspace.nodes.remove(&id);
        workspace.node_ids.remove(&path);
        workspace.directory_requests.remove(&id);
    }
    if let Some(parent_id) = workspace.node_ids.get(&plan.parent_node.relative) {
        let revision = workspace
            .directory_requests
            .entry(parent_id.clone())
            .or_default();
        *revision = revision.wrapping_add(1);
    }
    // Persisted annotations and recent files deliberately remain, matching main.
    if let Some(index) = &workspace.index {
        index.rebuild();
    }
}

impl WorkspaceSessions {
    pub(crate) fn prepare_trash(
        &self,
        files: &FileSessions,
        workspace_id: &str,
        node_id: &str,
    ) -> Result<TrashPreparation, FileError> {
        let mut session = self.lock()?;
        if session.trash_plan.is_some() {
            return Err(FileError::new(
                "workspaceTrashBusy",
                "cancel the preceding preparation before starting another",
            ));
        }
        let workspace = Self::matching(&mut session, workspace_id)?;
        let node = workspace
            .nodes
            .get(node_id)
            .cloned()
            .ok_or_else(|| FileError::new("workspaceNode", "registered node required"))?;
        if node.relative.as_os_str().is_empty() {
            return Err(FileError::new(
                "workspaceNode",
                "workspace root cannot be trashed",
            ));
        }
        let (_, parent_node) = workspace.creation_parent(&node)?;
        let entry = workspace.rename_entry(node_id).ok_or_else(paths::changed)?;
        // Wait for already-started native saves; capture their final version and baseline.
        let records = files
            .0
            .lock()
            .map_err(|_| FileError::new("state", "file state unavailable"))?;
        paths::root_is_current(&workspace.path, workspace.identity)?;
        let parent = creation_paths::directory(&workspace.root, &parent_node)?;
        let (source, before) = rename_paths::source(&parent, &node)?;
        rename_paths::require_source(&workspace.root, &parent_node, &node, &source, &before)?;
        let source_path = workspace.path.join(&node.relative);
        let captured = records
            .iter()
            .filter(|(_, record)| affected(&record.path, &source_path, node.is_directory))
            .map(|(id, record)| (id.clone(), record.clone()))
            .collect();
        let plan = TrashPlan {
            workspace_id: workspace_id.into(),
            node_id: node_id.into(),
            operation_id: uuid::Uuid::new_v4().to_string(),
            root_path: workspace.path.clone(),
            root: workspace.root.clone(),
            root_identity: workspace.identity,
            node,
            parent_node,
            before,
            entry: entry.clone(),
            records: captured,
            prepared_at: Instant::now(),
            consumed: false,
            moved: false,
        };
        let affected_document_ids = plan.affected_ids();
        let documents = affected_document_ids
            .iter()
            .map(|id| {
                let record = &plan.records[id];
                TrashDocument {
                    id: id.clone(),
                    path: record.path.to_string_lossy().into_owned(),
                    name: record
                        .path
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned(),
                    version: record.version.clone(),
                }
            })
            .collect();
        let result = TrashPreparation {
            workspace_id: workspace_id.into(),
            node_id: node_id.into(),
            operation_id: plan.operation_id.clone(),
            entry,
            documents,
            affected_document_ids,
        };
        session.trash_plan = Some(plan);
        Ok(result)
    }

    pub(crate) fn trash_node(
        &self,
        files: &FileSessions,
        disk: &DiskState,
        workspace_id: &str,
        node_id: &str,
        operation_id: &str,
    ) -> Result<TrashResult, FileError> {
        self.trash_with(
            files,
            disk,
            workspace_id,
            node_id,
            operation_id,
            trash_platform::trash,
        )
    }

    pub(super) fn trash_with(
        &self,
        files: &FileSessions,
        disk: &DiskState,
        workspace_id: &str,
        node_id: &str,
        operation_id: &str,
        adapter: impl FnOnce(&Path, bool, Identity) -> Result<TrashReceipt, FileError>,
    ) -> Result<TrashResult, FileError> {
        // Root changes, opens, manual saves and automatic saves cannot pass this operation.
        // The command runs on Tauri's blocking worker, not the UI thread.
        let mut session = self.lock()?;
        let Session {
            workspace,
            trash_plan,
            ..
        } = &mut *session;
        let plan = trash_plan
            .as_mut()
            .filter(|plan| plan.matches(workspace_id, node_id, operation_id))
            .ok_or_else(expired)?;
        if plan.consumed || plan.prepared_at.elapsed() >= PREPARATION_LIFETIME {
            return Err(expired());
        }
        plan.consumed = true;
        let workspace = workspace
            .as_mut()
            .filter(|root| root.info.id == workspace_id)
            .ok_or_else(paths::changed)?;
        if workspace.nodes.get(node_id) != Some(&plan.node) {
            return Err(paths::changed());
        }
        let records = files
            .0
            .lock()
            .map_err(|_| FileError::new("state", "file state unavailable"))?;
        let source_path = plan.root_path.join(&plan.node.relative);
        if records
            .values()
            .any(|record| affected(&record.path, &source_path, plan.node.is_directory))
        {
            return Err(FileError::new(
                "workspaceTrashOpenDocuments",
                "all currently registered related documents must be closed",
            ));
        }
        let source = validate(plan)?;
        let mut disk = disk
            .0
            .lock()
            .map_err(|_| FileError::new("state", "disk state unavailable"))?;
        let outcome = adapter(
            &source_path,
            plan.node.is_directory,
            Identity::of(&source.metadata()?),
        );
        let mut result = TrashResult {
            workspace_id: workspace_id.into(),
            node_id: node_id.into(),
            entry: plan.entry.clone(),
            affected_document_ids: plan.affected_ids(),
            trashed: false,
            confirmed: false,
            warning: None,
        };
        match outcome {
            Ok(receipt) => {
                plan.moved = true;
                result.trashed = true;
                match confirm(plan, &source, &receipt) {
                    Ok(()) => {
                        result.confirmed = true;
                    }
                    Err(error) => {
                        result.warning = Some(incomplete(error));
                    }
                }
            }
            Err(error) => {
                if validate(plan).is_ok() {
                    return Err(error);
                }
                // Some system services may move the item then report failure.
                plan.moved = true;
                result.warning = Some(incomplete(error));
            }
        }
        if result.confirmed {
            for id in &result.affected_document_ids {
                disk.forget(id);
            }
            prune(workspace, plan);
            *trash_plan = None;
        }
        Ok(result)
    }

    pub(crate) fn cancel_trash(
        &self,
        files: &FileSessions,
        disk: &DiskState,
        workspace_id: &str,
        node_id: &str,
        operation_id: &str,
        restore_ids: &[String],
    ) -> Result<(), FileError> {
        let mut session = self.lock()?;
        let Some(plan) = session
            .trash_plan
            .as_ref()
            .filter(|plan| plan.matches(workspace_id, node_id, operation_id))
        else {
            // Cancelling an old result must never discard a newer preparation.
            return if restore_ids.is_empty() {
                Ok(())
            } else {
                Err(expired())
            };
        };
        let restore: HashSet<_> = restore_ids.iter().collect();
        if restore.iter().any(|id| !plan.records.contains_key(*id)) {
            return Err(expired());
        }
        let mut records = files
            .0
            .lock()
            .map_err(|_| FileError::new("state", "file state unavailable"))?;
        let mut disk = disk
            .0
            .lock()
            .map_err(|_| FileError::new("state", "disk state unavailable"))?;
        let mut closed = files
            .1
            .lock()
            .map_err(|_| FileError::new("state", "closed file state unavailable"))?;
        let safe = !plan.moved && validate(plan).is_ok();
        for id in restore {
            if let std::collections::hash_map::Entry::Vacant(entry) = records.entry(id.clone()) {
                let mut record = plan.records[id].clone();
                // Save As can finish after prepare and before release, without changing
                // the original file's contents or version. The newest close records the
                // path actually released; do not re-enable ordinary writes to an old path.
                let released_path_changed = closed
                    .iter()
                    .rev()
                    .find(|(closed_id, _)| closed_id == id)
                    .is_some_and(|(_, path)| path != &record.path);
                record.path_uncertain |= !safe || released_path_changed;
                if !safe || released_path_changed {
                    record.path_uncertain_code = "workspaceTrashIncomplete";
                }
                entry.insert(record);
                disk.forget(id);
            }
            closed.retain(|(closed_id, _)| closed_id != id);
        }
        session.trash_plan = None;
        Ok(())
    }
}
