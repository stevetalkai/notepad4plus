use super::{
    paths::{self, Node},
    search_read::verify_scope,
    search_scope::SearchScope,
    WorkspaceSessions,
};
use crate::files::FileError;
use std::path::PathBuf;

impl WorkspaceSessions {
    pub fn replace_history_scope(&self, workspace_id: &str) -> Result<SearchScope, FileError> {
        let session = self.lock()?;
        let workspace = session
            .workspace
            .as_ref()
            .filter(|workspace| workspace.info.id == workspace_id)
            .ok_or_else(paths::changed)?;
        let scope = SearchScope {
            workspace_id: workspace.info.id.clone(),
            directory_id: workspace.info.root_id.clone(),
            name: workspace.info.name.clone(),
            path: workspace.info.path.clone(),
            relative_root: PathBuf::new(),
            root_path: workspace.path.clone(),
            root: workspace.root.clone(),
            root_identity: workspace.identity,
            node: Node {
                relative: PathBuf::new(),
                chain: vec![],
                is_directory: true,
            },
        };
        drop(session);
        verify_scope(&scope)?;
        Ok(scope)
    }
}
