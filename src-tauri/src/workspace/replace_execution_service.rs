use super::{
    paths::Node, replace_backup_store::ReplaceBackupStore, replace_execute::ExecutionStage,
    replace_execution_models::ReplaceExecutionResult, replace_models::ReplacePreviewSession,
    search_scope::SearchScope, WorkspaceSessions,
};
use crate::files::{disk_state::DiskState, FileError, FileSessions};
use std::collections::BTreeSet;

impl WorkspaceSessions {
    pub(super) fn execute_replace(
        &self,
        request: ReplacePreviewSession,
        backup: &ReplaceBackupStore,
        files: &FileSessions,
        disk: &DiskState,
        hook: impl FnMut(ExecutionStage),
    ) -> Result<ReplaceExecutionResult, FileError> {
        let preview = self.captured_replace_preview(&request)?;
        let _mutation = self.begin_replace_mutation(&preview.scope)?;
        let mut directories = BTreeSet::new();
        let mut result = preview.execute(backup, files, hook, |file, written| {
            self.observe_replace_node(
                &preview.scope,
                &file.node,
                written,
                files,
                disk,
                &mut directories,
            )
        })?;
        result.refresh_directory_ids = directories.into_iter().collect();
        // Return the result even if cancellation replaced/closed the root.
        // The old execution may have physically modified files already.
        Ok(result)
    }

    pub fn observe_replace_node(
        &self,
        scope: &SearchScope,
        original: &Node,
        written: Option<&Node>,
        files: &FileSessions,
        disk: &DiskState,
        directories: &mut BTreeSet<String>,
    ) -> Result<Vec<String>, FileError> {
        let path = scope.root_path.join(&original.relative);
        let ids = {
            let mut records = files
                .0
                .lock()
                .map_err(|_| FileError::new("state", "file state unavailable after replacement"))?;
            let mut ids = vec![];
            for (id, record) in records.iter_mut().filter(|(_, record)| record.path == path) {
                ids.push(id.clone());
                if written.is_none() {
                    record.path_uncertain = true;
                    record.path_uncertain_code = "workspaceReplaceUncertain";
                }
                // Keep the original version and saved_text until the existing
                // disk-read acceptance flow accepts the reload. A late save of
                // the old version must see a changed disk and be rejected.
            }
            ids.sort();
            ids
        };
        {
            let mut cache = disk
                .0
                .lock()
                .map_err(|_| FileError::new("state", "disk state unavailable after replacement"))?;
            for id in &ids {
                cache.forget(id);
            }
        }
        let mut session = self.lock()?;
        if let Some(workspace) = session.workspace.as_mut().filter(|workspace| {
            workspace.info.id == scope.workspace_id && workspace.identity == scope.root_identity
        }) {
            if let Some(search) = workspace.search.take() {
                search.cancel();
            }
            if let Some(index) = workspace.index.take() {
                index.cancel();
            }
            workspace.search_revision = workspace.search_revision.wrapping_add(1);
            if let Some(parent) = original.relative.parent() {
                if let Some(parent_id) = workspace.node_ids.get(parent) {
                    directories.insert(parent_id.clone());
                    let revision = workspace
                        .directory_requests
                        .entry(parent_id.clone())
                        .or_default();
                    *revision = revision.wrapping_add(1);
                }
            }
            if let Some(node_id) = workspace.node_ids.remove(&original.relative) {
                // Atomic replacement creates a new filesystem identity. A
                // stale tree action must not silently acquire that new file;
                // the next parent listing registers its new opaque ID.
                workspace.nodes.remove(&node_id);
            }
        }
        Ok(ids)
    }
}
