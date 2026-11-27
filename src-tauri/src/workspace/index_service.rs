use super::{
    index_controller::{IndexController, IndexEmitter},
    index_models::{FindRequest, FindResult, IndexSnapshot, RevealRequest, RevealResult},
    index_scan::IndexRoot,
    paths, WorkspaceSessions,
};
use crate::files::{opened, DocumentFile, FileError, FileSessions};
use std::{path::PathBuf, sync::Arc};

impl WorkspaceSessions {
    pub(super) fn start_index(
        &self,
        workspace_id: &str,
        emitter: IndexEmitter,
    ) -> Result<Arc<IndexController>, FileError> {
        let mut session = self.lock()?;
        let workspace = Self::matching(&mut session, workspace_id)?;
        if workspace.index.is_none() {
            workspace.index = Some(IndexController::new(
                IndexRoot {
                    id: workspace.info.id.clone(),
                    path: workspace.path.clone(),
                    directory: workspace.root.clone(),
                    identity: workspace.identity,
                },
                emitter,
            ));
        }
        Ok(workspace.index.as_ref().unwrap().clone())
    }

    pub(crate) fn stop_index(&self) {
        if let Ok(mut session) = self.lock() {
            if let Some(index) = session
                .workspace
                .as_mut()
                .and_then(|workspace| workspace.index.take())
            {
                index.cancel();
            }
        }
    }

    fn current_index(&self, workspace_id: &str) -> Result<Arc<IndexController>, FileError> {
        let mut session = self.lock()?;
        let workspace = Self::matching(&mut session, workspace_id)?;
        paths::root_is_current(&workspace.path, workspace.identity)?;
        workspace
            .index
            .as_ref()
            .cloned()
            .ok_or_else(|| FileError::new("workspaceIndexRead", "index has not started"))
    }

    pub(super) fn read_index(
        &self,
        workspace_id: &str,
        rebuild: bool,
        emitter: IndexEmitter,
    ) -> Result<IndexSnapshot, FileError> {
        let mut index = self.start_index(workspace_id, emitter.clone())?;
        if rebuild && !index.rebuild() {
            let mut session = self.lock()?;
            let root = Self::matching(&mut session, workspace_id)?;
            if root
                .index
                .as_ref()
                .is_some_and(|current| Arc::ptr_eq(current, &index))
            {
                root.index = Some(IndexController::restart(&index, emitter.clone()));
            }
            index = root.index.as_ref().ok_or_else(paths::changed)?.clone();
        }
        index.snapshot()
    }

    pub(super) fn find_files(&self, request: FindRequest) -> Result<FindResult, FileError> {
        let index = self.current_index(&request.workspace_id)?;
        let result = index.find(&request)?;
        let current = self.current_index(&request.workspace_id)?;
        if !Arc::ptr_eq(&current, &index) {
            return Err(paths::changed());
        }
        Ok(result)
    }

    pub(super) fn open_index_file(
        &self,
        documents: &FileSessions,
        workspace_id: &str,
        file_id: &str,
    ) -> Result<DocumentFile, FileError> {
        self.open_index_before_register(documents, workspace_id, file_id, || {})
    }

    pub(super) fn open_index_before_register(
        &self,
        documents: &FileSessions,
        workspace_id: &str,
        file_id: &str,
        before_register: impl FnOnce(),
    ) -> Result<DocumentFile, FileError> {
        let index = self.current_index(workspace_id)?;
        let relative = index.path(file_id)?;
        let node = paths::file_node(&index.root.directory, &relative)?;
        let (record, text) = paths::with_verified_file(
            &index.root.directory,
            &node,
            || {},
            |file| {
                crate::files::stream::from_file(
                    index.root.path.join(&relative),
                    file.try_clone()?.into_std(),
                    None,
                )
            },
        )?;
        paths::root_is_current(&index.root.path, index.root.identity)?;
        before_register();
        let mut session = self.lock()?;
        let root = Self::matching(&mut session, workspace_id)?;
        let current = root.index.as_ref().ok_or_else(paths::changed)?;
        if !Arc::ptr_eq(current, &index) || current.path(file_id)? != relative {
            return Err(paths::changed());
        }
        paths::root_is_current(&root.path, root.identity)?;
        if paths::file_node(&root.root, &relative)? != node {
            return Err(paths::changed());
        }
        opened::register(documents, record, text)
    }

    pub(super) fn reveal_document(
        &self,
        documents: &FileSessions,
        request: RevealRequest,
    ) -> Result<RevealResult, FileError> {
        let (path, relative, root_id) = {
            let mut session = self.lock()?;
            let root = Self::matching(&mut session, &request.workspace_id)?;
            paths::root_is_current(&root.path, root.identity)?;
            let records = documents
                .0
                .lock()
                .map_err(|_| FileError::new("state", "file state unavailable"))?;
            let path = records
                .get(&request.document_id)
                .ok_or_else(|| FileError::new("notFound", "registered document required"))?
                .path
                .clone();
            let relative = path
                .strip_prefix(&root.path)
                .map_err(|_| {
                    FileError::new("workspaceOutside", "document is outside the selected root")
                })?
                .to_path_buf();
            paths::file_node(&root.root, &relative)?;
            (path, relative, root.info.root_id.clone())
        };
        let counts =
            self.registered_directory_counts(&request.workspace_id, &request.requested_counts)?;
        let mut directory_id = root_id;
        let mut target = PathBuf::new();
        let mut directories = Vec::new();
        let mut ancestors = Vec::new();
        let components: Vec<_> = relative.components().collect();
        let mut node_id = String::new();
        for (position, component) in components.iter().enumerate() {
            target.push(component.as_os_str());
            let (page, target_id) = self.reveal_directory_target(
                &request.workspace_id,
                &directory_id,
                &target,
                counts.get(&directory_id).copied().unwrap_or(200),
                request.locale.as_deref(),
            )?;
            directories.push(page);
            if position + 1 == components.len() {
                node_id = target_id;
            } else {
                ancestors.push(target_id.clone());
                directory_id = target_id;
            }
        }
        let mut session = self.lock()?;
        let root = Self::matching(&mut session, &request.workspace_id)?;
        paths::root_is_current(&root.path, root.identity)?;
        paths::file_node(&root.root, &relative)?;
        let records = documents
            .0
            .lock()
            .map_err(|_| FileError::new("state", "file state unavailable"))?;
        if records
            .get(&request.document_id)
            .is_none_or(|record| record.path != path)
        {
            return Err(paths::changed());
        }
        Ok(RevealResult {
            workspace_id: request.workspace_id,
            node_id,
            ancestor_directory_ids: ancestors,
            directories,
        })
    }
}
