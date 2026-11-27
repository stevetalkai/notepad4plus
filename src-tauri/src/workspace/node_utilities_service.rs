use super::{
    node_utilities_models::{NodeTextKind, NodeTextResult, ShowNodeMode, ShowNodeResult},
    node_utilities_platform,
    paths::{self, Node},
    session::Workspace,
    WorkspaceSessions,
};
use crate::files::FileError;
use std::{ffi::OsStr, path::Path};

pub(super) fn copy_text(native: &OsStr) -> Result<String, FileError> {
    native.to_str().map(str::to_owned).ok_or_else(|| {
        FileError::new(
            "workspaceNodeTextEncoding",
            "native path or name cannot be represented as Unicode text without loss",
        )
    })
}

fn registered(workspace: &Workspace, node_id: &str) -> Result<Node, FileError> {
    workspace
        .nodes
        .get(node_id)
        .filter(|node| !node.relative.as_os_str().is_empty())
        .cloned()
        .ok_or_else(|| FileError::new("workspaceNode", "registered non-root node required"))
}

fn validate(workspace: &Workspace, node: &Node) -> Result<(), FileError> {
    paths::root_is_current(&workspace.path, workspace.identity)?;
    if paths::resolve_node(&workspace.root, &node.relative)? != *node {
        return Err(paths::changed());
    }
    paths::root_is_current(&workspace.path, workspace.identity)
}

impl WorkspaceSessions {
    pub(crate) fn read_node_text(
        &self,
        workspace_id: &str,
        node_id: &str,
        kind: NodeTextKind,
    ) -> Result<NodeTextResult, FileError> {
        self.node_text_before_finish(workspace_id, node_id, kind, || {})
    }

    pub(super) fn node_text_before_finish(
        &self,
        workspace_id: &str,
        node_id: &str,
        kind: NodeTextKind,
        before_finish: impl FnOnce(),
    ) -> Result<NodeTextResult, FileError> {
        let mut session = self.lock()?;
        let workspace = Self::matching(&mut session, workspace_id)?;
        let node = registered(workspace, node_id)?;
        validate(workspace, &node)?;
        let path = workspace.path.join(&node.relative);
        let native_text = match kind {
            NodeTextKind::Path => path.as_os_str(),
            NodeTextKind::Name => node.relative.file_name().ok_or_else(paths::changed)?,
        };
        let text = copy_text(native_text)?;
        before_finish();
        validate(workspace, &node)?;
        Ok(NodeTextResult {
            workspace_id: workspace_id.into(),
            node_id: node_id.into(),
            entry: workspace.rename_entry(node_id).ok_or_else(paths::changed)?,
            text,
        })
    }

    pub(crate) fn show_node(
        &self,
        workspace_id: &str,
        node_id: &str,
    ) -> Result<ShowNodeResult, FileError> {
        self.show_node_with(workspace_id, node_id, node_utilities_platform::show)
    }

    pub(super) fn show_node_with(
        &self,
        workspace_id: &str,
        node_id: &str,
        adapter: impl FnOnce(
            &Path,
            bool,
            &(dyn Fn() -> Result<(), FileError> + Sync),
        ) -> Result<ShowNodeMode, FileError>,
    ) -> Result<ShowNodeResult, FileError> {
        // Keep root switching and native tree mutations behind this request. External
        // processes can still replace a path after the final check before the OS call.
        let mut session = self.lock()?;
        let workspace = Self::matching(&mut session, workspace_id)?;
        let node = registered(workspace, node_id)?;
        let recheck = || validate(workspace, &node);
        recheck()?;
        let mode = adapter(
            &workspace.path.join(&node.relative),
            node.is_directory,
            &recheck,
        )?;
        recheck()?;
        Ok(ShowNodeResult {
            workspace_id: workspace_id.into(),
            node_id: node_id.into(),
            entry: workspace.rename_entry(node_id).ok_or_else(paths::changed)?,
            mode,
        })
    }
}
