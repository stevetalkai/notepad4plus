use super::{paths, search_read::verify_scope, search_scope::SearchScope, WorkspaceSessions};
use crate::files::FileError;

pub struct ReplaceMutation<'a> {
    state: &'a WorkspaceSessions,
    scope: SearchScope,
}

impl WorkspaceSessions {
    pub fn begin_replace_mutation(
        &self,
        scope: &SearchScope,
    ) -> Result<ReplaceMutation<'_>, FileError> {
        verify_scope(scope)?;
        let mut session = self.lock()?;
        let workspace = session
            .workspace
            .as_mut()
            .filter(|workspace| {
                workspace.info.id == scope.workspace_id && workspace.identity == scope.root_identity
            })
            .ok_or_else(paths::changed)?;
        if workspace.replace_mutation {
            return Err(FileError::new(
                "workspaceSearchBusy",
                "workspace file operation is running",
            ));
        }
        workspace.replace_mutation = true;
        Ok(ReplaceMutation {
            state: self,
            scope: scope.clone(),
        })
    }
}

impl Drop for ReplaceMutation<'_> {
    fn drop(&mut self) {
        if let Ok(mut session) = self.state.lock() {
            if let Some(workspace) = session.workspace.as_mut().filter(|workspace| {
                workspace.info.id == self.scope.workspace_id
                    && workspace.identity == self.scope.root_identity
            }) {
                workspace.replace_mutation = false;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guard_rejects_overlap_and_never_unlocks_a_replacement_workspace() {
        let directory = tempfile::tempdir().unwrap();
        let state = WorkspaceSessions::default();
        let old = state
            .select(state.begin_pick().unwrap(), directory.path())
            .unwrap();
        let scope = state.replace_history_scope(&old.id).unwrap();
        let guard = state.begin_replace_mutation(&scope).unwrap();
        assert!(state.begin_replace_mutation(&scope).is_err());
        state.close(&old.id).unwrap();
        let next = state
            .select(state.begin_pick().unwrap(), directory.path())
            .unwrap();
        let next_scope = state.replace_history_scope(&next.id).unwrap();
        let next_guard = state.begin_replace_mutation(&next_scope).unwrap();
        drop(guard);
        assert!(state.begin_replace_mutation(&next_scope).is_err());
        drop(next_guard);
        assert!(state.begin_replace_mutation(&next_scope).is_ok());
    }
}
