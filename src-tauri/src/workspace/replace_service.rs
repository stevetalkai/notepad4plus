use super::{
    paths,
    replace_controller::ReplacePreviewController,
    replace_models::{
        ReplacePreviewInfo, ReplacePreviewRequest, ReplacePreviewSession, ReplacePreviewUpdate,
        ReplacePreviewValidation,
    },
    search_read::verify_scope,
    search_scope::SearchScope,
    WorkspaceSessions,
};
use crate::files::FileError;
use std::sync::Arc;

fn unavailable() -> FileError {
    FileError::new(
        "workspaceReplaceUnavailable",
        "replacement preview is no longer current",
    )
}

impl WorkspaceSessions {
    pub(super) fn start_replace_preview(
        &self,
        request: ReplacePreviewRequest,
    ) -> Result<ReplacePreviewInfo, FileError> {
        let (scope, revision) = {
            let mut session = self.lock()?;
            let workspace = session
                .workspace
                .as_mut()
                .filter(|w| w.info.id == request.search.workspace_id)
                .ok_or_else(paths::changed)?;
            let node = workspace.creation_node(&request.search.directory_id, true)?;
            workspace.replace_revision = workspace.replace_revision.wrapping_add(1);
            let scope = SearchScope {
                workspace_id: request.search.workspace_id.clone(),
                directory_id: request.search.directory_id.clone(),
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
            (scope, workspace.replace_revision)
        };
        // Invalid regex/filter/input must preserve the previous valid preview.
        let preview = Arc::new(ReplacePreviewController::new(scope, request)?);
        verify_scope(&preview.scope)?;
        let mut session = self.lock()?;
        let workspace = session
            .workspace
            .as_mut()
            .filter(|w| w.info.id == preview.info.workspace_id)
            .ok_or_else(paths::changed)?;
        if workspace.replace_revision != revision
            || workspace.identity != preview.scope.root_identity
        {
            return Err(unavailable());
        }
        let info = preview.info.clone();
        if let Some(previous) = workspace.replace_preview.replace(preview) {
            previous.cancel();
        }
        Ok(info)
    }

    pub(super) fn captured_replace_preview(
        &self,
        request: &ReplacePreviewSession,
    ) -> Result<Arc<ReplacePreviewController>, FileError> {
        let session = self.lock()?;
        session
            .workspace
            .as_ref()
            .filter(|w| w.info.id == request.workspace_id)
            .and_then(|w| w.replace_preview.as_ref())
            .filter(|p| p.info.preview_id == request.preview_id)
            .cloned()
            .ok_or_else(unavailable)
    }

    pub(super) fn replace_preview_page(
        &self,
        request: ReplacePreviewSession,
    ) -> Result<ReplacePreviewUpdate, FileError> {
        let preview = self.captured_replace_preview(&request)?;
        let update = preview.page()?;
        if !Arc::ptr_eq(&self.captured_replace_preview(&request)?, &preview) {
            return Err(unavailable());
        }
        Ok(update)
    }

    pub(super) fn cancel_replace_preview(
        &self,
        request: ReplacePreviewSession,
    ) -> Result<bool, FileError> {
        let Ok(preview) = self.captured_replace_preview(&request) else {
            return Ok(false);
        };
        preview.cancel();
        Ok(true)
    }

    pub(super) fn validate_replace_preview(
        &self,
        request: ReplacePreviewSession,
    ) -> Result<ReplacePreviewValidation, FileError> {
        self.validate_replace_preview_before_file(request, |_| {})
    }

    pub(super) fn validate_replace_preview_before_file(
        &self,
        request: ReplacePreviewSession,
        before_file: impl FnMut(usize),
    ) -> Result<ReplacePreviewValidation, FileError> {
        let preview = self.captured_replace_preview(&request)?;
        let validation = preview.validate_before_file(before_file)?;
        if !Arc::ptr_eq(&self.captured_replace_preview(&request)?, &preview) {
            return Err(unavailable());
        }
        Ok(validation)
    }

    pub(crate) fn stop_replace_preview(&self) {
        if let Ok(session) = self.lock() {
            if let Some(preview) = session
                .workspace
                .as_ref()
                .and_then(|w| w.replace_preview.as_ref())
            {
                preview.cancel();
            }
        }
    }
}
