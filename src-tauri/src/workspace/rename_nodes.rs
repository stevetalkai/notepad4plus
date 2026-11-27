use super::{paths::Node, session::Workspace, tree::WorkspaceEntry};
use std::{ffi::OsStr, path::Path};

impl Workspace {
    pub(super) fn renamed_nodes(
        &mut self,
        parent_id: &str,
        source: &Node,
        name: &OsStr,
    ) -> Vec<WorkspaceEntry> {
        let destination = source.relative.with_file_name(name);
        let depth = source.chain.len() - 1;
        let mut changed = Vec::new();
        for (id, node) in &mut self.nodes {
            let Ok(tail) = node.relative.strip_prefix(&source.relative) else {
                continue;
            };
            // Strip_prefix compares native path components, never lossy display prefixes.
            if !source.is_directory && !tail.as_os_str().is_empty() {
                continue;
            }
            node.relative = if tail.as_os_str().is_empty() {
                destination.clone()
            } else {
                destination.join(tail)
            };
            node.chain[depth].0 = name.into();
            changed.push(entry(&self.path, id, node));
        }
        // Drop stale registrations at the destination, but keep every moved opaque ID.
        let moved: std::collections::HashSet<_> = changed.iter().map(|e| e.id.clone()).collect();
        self.nodes
            .retain(|id, node| moved.contains(id) || !node.relative.starts_with(&destination));
        self.node_ids = self
            .nodes
            .iter()
            .map(|(id, node)| (node.relative.clone(), id.clone()))
            .collect();
        self.directory_requests
            .retain(|id, _| self.nodes.contains_key(id));
        let parent_id = parent_id.to_owned();
        for id in moved.iter().chain(std::iter::once(&parent_id)) {
            if id == &parent_id || self.nodes.get(id).is_some_and(|n| n.is_directory) {
                let request = self.directory_requests.entry(id.clone()).or_default();
                *request = request.wrapping_add(1);
            }
        }
        changed.sort_by(|a, b| a.id.cmp(&b.id));
        changed
    }

    pub(super) fn rename_entry(&self, id: &str) -> Option<WorkspaceEntry> {
        self.nodes.get(id).map(|node| entry(&self.path, id, node))
    }
}

fn entry(root: &Path, id: &str, node: &Node) -> WorkspaceEntry {
    WorkspaceEntry {
        id: id.into(),
        name: node
            .relative
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        path: root.join(&node.relative).to_string_lossy().into_owned(),
        is_directory: node.is_directory,
    }
}
