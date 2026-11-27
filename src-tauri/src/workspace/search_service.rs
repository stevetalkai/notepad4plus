use super::{
    paths,
    search_controller::{SearchController, SearchEmitter},
    search_models::{
        SearchInfo, SearchOpenRequest, SearchRequest, SearchSessionRequest, SearchUpdate,
    },
    search_read::verify_scope,
    search_scope::SearchScope,
    WorkspaceSessions,
};
use crate::files::{opened, DocumentFile, FileError, FileSessions};
use std::sync::Arc;

fn unavailable() -> FileError {
    FileError::new(
        "workspaceSearchUnavailable",
        "search session is no longer current",
    )
}

impl WorkspaceSessions {
    pub(super) fn start_search(&self, request: SearchRequest) -> Result<SearchInfo, FileError> {
        let (scope, revision) = {
            let mut session = self.lock()?;
            let workspace = session
                .workspace
                .as_mut()
                .filter(|w| w.info.id == request.workspace_id)
                .ok_or_else(paths::changed)?;
            let node = workspace.creation_node(&request.directory_id, true)?;
            workspace.search_revision = workspace.search_revision.wrapping_add(1);
            let scope = SearchScope {
                workspace_id: request.workspace_id.clone(),
                directory_id: request.directory_id.clone(),
                name: if node.relative.as_os_str().is_empty() {
                    workspace.info.name.clone()
                } else {
                    node.relative
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned()
                },
                path: workspace
                    .path
                    .join(&node.relative)
                    .to_string_lossy()
                    .into_owned(),
                relative_root: node.relative.clone(),
                root_path: workspace.path.clone(),
                root: workspace.root.clone(),
                root_identity: workspace.identity,
                node,
            };
            (scope, workspace.search_revision)
        };
        let search = Arc::new(SearchController::new(scope, request)?);
        verify_scope(&search.scope)?;
        let mut session = self.lock()?;
        let workspace = session
            .workspace
            .as_mut()
            .filter(|w| w.info.id == search.info.workspace_id)
            .ok_or_else(paths::changed)?;
        if workspace.search_revision != revision || workspace.identity != search.scope.root_identity
        {
            return Err(unavailable());
        }
        let info = search.info.clone();
        if let Some(previous) = workspace.search.replace(search) {
            previous.cancel();
        }
        Ok(info)
    }

    fn captured_search(
        &self,
        workspace_id: &str,
        search_id: &str,
    ) -> Result<Arc<SearchController>, FileError> {
        let session = self.lock()?;
        session
            .workspace
            .as_ref()
            .filter(|w| w.info.id == workspace_id)
            .and_then(|w| w.search.as_ref())
            .filter(|s| s.info.search_id == search_id)
            .cloned()
            .ok_or_else(unavailable)
    }

    pub(super) fn search_page(
        &self,
        request: SearchSessionRequest,
        emit: SearchEmitter,
    ) -> Result<SearchUpdate, FileError> {
        let search = self.captured_search(&request.workspace_id, &request.search_id)?;
        let update = search.page(emit)?;
        let current = self.captured_search(&request.workspace_id, &request.search_id)?;
        if !Arc::ptr_eq(&current, &search) {
            return Err(unavailable());
        }
        Ok(update)
    }

    pub(super) fn cancel_search(&self, request: SearchSessionRequest) -> Result<bool, FileError> {
        // Late cleanup of an older search must never cancel its replacement.
        let Ok(search) = self.captured_search(&request.workspace_id, &request.search_id) else {
            return Ok(false);
        };
        search.cancel();
        Ok(true)
    }

    pub(crate) fn stop_search(&self) {
        if let Ok(session) = self.lock() {
            if let Some(search) = session.workspace.as_ref().and_then(|w| w.search.as_ref()) {
                search.cancel();
            }
        }
    }

    pub(super) fn open_search_result(
        &self,
        documents: &FileSessions,
        request: SearchOpenRequest,
    ) -> Result<DocumentFile, FileError> {
        self.open_search_before_register(documents, request, || {})
    }

    pub(super) fn open_search_before_register(
        &self,
        documents: &FileSessions,
        request: SearchOpenRequest,
        before_register: impl FnOnce(),
    ) -> Result<DocumentFile, FileError> {
        let search = self.captured_search(&request.workspace_id, &request.search_id)?;
        let node = search.result_node(&request.match_id)?;
        verify_scope(&search.scope)?;
        let before = paths::file_stamp(&search.scope.root, &node)?;
        let (record, text) = paths::with_verified_file(
            &search.scope.root,
            &node,
            || {},
            |file| {
                crate::files::stream::from_file(
                    search.scope.root_path.join(&node.relative),
                    file.try_clone()?.into_std(),
                    None,
                )
            },
        )?;
        before_register();
        verify_scope(&search.scope)?;
        let after = paths::file_stamp(&search.scope.root, &node)?;
        if !paths::same_contents_metadata(&before, &after) {
            return Err(paths::changed());
        }
        let session = self.lock()?;
        let workspace = session
            .workspace
            .as_ref()
            .filter(|w| w.info.id == request.workspace_id)
            .ok_or_else(paths::changed)?;
        if !workspace
            .search
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, &search))
        {
            return Err(unavailable());
        }
        if paths::file_node(&workspace.root, &node.relative)? != node {
            return Err(paths::changed());
        }
        opened::register(documents, record, text)
    }
}
