use super::{
    creation_paths::{self, Names},
    paths::{self, Identity, Node},
    session::Workspace,
    tree::WorkspaceEntry,
    WorkspaceSessions,
};
use crate::files::FileError;
use serde::Serialize;
use std::io::Write;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreationResult {
    pub workspace_id: String,
    pub parent_id: String,
    pub entry: WorkspaceEntry,
}

fn perform(
    workspace: &mut Workspace,
    id: &str,
    duplicate: bool,
) -> Result<CreationResult, FileError> {
    let node = workspace.creation_node(id, !duplicate)?;
    let (parent_id, parent_node) = if duplicate {
        workspace.creation_parent(&node)?
    } else {
        (id.to_owned(), node.clone())
    };
    paths::root_is_current(&workspace.path, workspace.identity)?;
    let parent = creation_paths::directory(&workspace.root, &parent_node)?;
    let mut source = if duplicate {
        Some(creation_paths::source(&workspace.root, &node)?)
    } else {
        None
    };
    let names = if duplicate {
        Names::copied(&node.relative)?
    } else {
        Names::Untitled
    };
    #[cfg(test)]
    super::creation_test_hooks::run(
        super::creation_test_hooks::Stage::BeforeCreate,
        &parent_node.relative,
    );
    paths::root_is_current(&workspace.path, workspace.identity)?;
    creation_paths::directory(&workspace.root, &parent_node)?;
    if let Some((file, before)) = &source {
        creation_paths::require_source(&workspace.root, &node, file, before)?;
    }
    let (name, mut output) = creation_paths::create(&parent, &names)?;
    let relative = parent_node.relative.join(&name);
    // No pathname-based rollback: a different program may replace even a freshly created name.
    let result = (|| {
        let created = output.metadata()?;
        paths::reject_link(&created)?;
        if !created.is_file() {
            return Err(paths::changed());
        }
        let identity = Identity::of(&created);
        #[cfg(test)]
        super::creation_test_hooks::run(super::creation_test_hooks::Stage::AfterCreate, &relative);
        let (length, expected_hash) = if let Some((input, before)) = &mut source {
            let copied = creation_paths::stream(input, Some(&mut output), before.len())?;
            output.flush()?;
            #[cfg(test)]
            super::creation_test_hooks::run(
                super::creation_test_hooks::Stage::AfterCopy,
                &relative,
            );
            creation_paths::require_source(&workspace.root, &node, input, before)?;
            let checked = creation_paths::stream(input, None, before.len())?;
            if copied != checked {
                return Err(paths::changed());
            }
            creation_paths::require_source(&workspace.root, &node, input, before)?;
            output.set_permissions(before.permissions())?;
            (before.len(), Some(copied))
        } else {
            (0, None)
        };
        output.sync_all()?;
        #[cfg(test)]
        super::creation_test_hooks::run(super::creation_test_hooks::Stage::BeforeCommit, &relative);
        paths::root_is_current(&workspace.path, workspace.identity)?;
        let current_parent = creation_paths::directory(&workspace.root, &parent_node)?;
        if let Some((file, before)) = &source {
            creation_paths::require_source(&workspace.root, &node, file, before)?;
        }
        creation_paths::require_destination(&current_parent, &name, &output, identity, length)?;
        let verified = output.metadata()?;
        if let Some(expected) = expected_hash {
            if creation_paths::stream(&mut output, None, length)? != expected {
                return Err(paths::changed());
            }
        }
        if !paths::same_contents_metadata(&verified, &output.metadata()?) {
            return Err(paths::changed());
        }
        paths::root_is_current(&workspace.path, workspace.identity)?;
        let final_parent = creation_paths::directory(&workspace.root, &parent_node)?;
        if let Some((file, before)) = &source {
            creation_paths::require_source(&workspace.root, &node, file, before)?;
        }
        creation_paths::require_destination(&final_parent, &name, &output, identity, length)?;
        let mut chain = parent_node.chain;
        chain.push((name, identity));
        let entry = workspace.register_created(
            &parent_id,
            Node {
                relative: relative.clone(),
                chain,
                is_directory: false,
            },
        );
        Ok(CreationResult {
            workspace_id: workspace.info.id.clone(),
            parent_id,
            entry,
        })
    })();
    result.map_err(|cause: FileError| {
        FileError::new(
            "workspaceCreationIncomplete",
            format!(
                "{}: {}: {} (a newly created file may remain; no pathname was deleted)",
                relative.to_string_lossy(),
                cause.code,
                cause.detail
            ),
        )
    })
}

impl WorkspaceSessions {
    pub(super) fn create_file(
        &self,
        workspace_id: &str,
        directory_id: &str,
    ) -> Result<CreationResult, FileError> {
        // Serialize writes with root replacement/close. Large copies can delay those commands,
        // while Tauri runs these synchronous async commands away from the UI thread.
        let mut session = self.lock()?;
        perform(
            Self::matching(&mut session, workspace_id)?,
            directory_id,
            false,
        )
    }

    pub(super) fn duplicate_file(
        &self,
        workspace_id: &str,
        node_id: &str,
    ) -> Result<CreationResult, FileError> {
        let mut session = self.lock()?;
        perform(Self::matching(&mut session, workspace_id)?, node_id, true)
    }
}
