use super::{
    annotation_models::AnnotationBinding,
    annotation_store::AnnotationStore,
    index_controller::IndexController,
    paths::{self, Identity, Node},
    records::RecordStore,
    tree::{self, WorkspaceEntry},
};
use crate::files::{opened, DocumentFile, FileError, FileSessions};
use cap_std::fs::Dir;
use serde::Serialize;
use std::{
    any::{Any, TypeId},
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub id: String,
    pub root_id: String,
    pub name: String,
    pub path: String,
    pub record_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryResult {
    pub directory_id: String,
    pub entries: Vec<WorkspaceEntry>,
    pub has_more: bool,
    pub visible_count: usize,
    pub total: usize,
}

/// Workspace features of a wrapping app keep their per-workspace state here,
/// under the same lock as the app's own; `cancel` runs when the workspace
/// closes or is replaced by another.
pub trait WorkspaceExtension: Any + Send + Sync {
    fn cancel(&self);
}

pub struct Workspace {
    pub(super) info: WorkspaceInfo,
    pub(super) path: PathBuf,
    pub(super) root: Arc<Dir>,
    pub(super) identity: Identity,
    pub(super) annotation_bindings: HashMap<String, AnnotationBinding>,
    pub(super) annotation_paths: HashMap<PathBuf, String>,
    pub(super) index: Option<Arc<IndexController>>,
    pub(super) search: Option<Arc<super::search_controller::SearchController>>,
    pub(super) search_revision: u64,
    pub(super) replace_preview: Option<Arc<super::replace_controller::ReplacePreviewController>>,
    pub(super) replace_revision: u64,
    pub(super) replace_mutation: bool,
    extensions: HashMap<TypeId, Box<dyn WorkspaceExtension>>,
    pub(super) nodes: HashMap<String, Node>,
    pub(super) node_ids: HashMap<PathBuf, String>,
    pub(super) directory_requests: HashMap<String, u64>,
}

impl Drop for Workspace {
    fn drop(&mut self) {
        // Never join while holding WorkspaceSessions: completion may need it.
        for extension in self.extensions.values() {
            extension.cancel();
        }
        if let Some(preview) = &self.replace_preview {
            preview.cancel();
        }
        if let Some(search) = &self.search {
            search.cancel();
        }
        if let Some(index) = &self.index {
            index.cancel();
        }
    }
}

impl Workspace {
    /// The state a wrapping app keeps for this workspace, created on first use.
    pub fn state<T: WorkspaceExtension + Default>(&mut self) -> &mut T {
        let state: &mut dyn Any = self
            .extensions
            .entry(TypeId::of::<T>())
            .or_insert_with(|| Box::new(T::default()))
            .as_mut();
        state.downcast_mut().expect("workspace state type")
    }

    pub fn info(&self) -> &WorkspaceInfo {
        &self.info
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn root(&self) -> &Arc<Dir> {
        &self.root
    }

    pub fn identity(&self) -> Identity {
        self.identity
    }

    pub fn index(&self) -> Option<&Arc<IndexController>> {
        self.index.as_ref()
    }

    #[cfg(any(test, feature = "test-support"))]
    pub fn set_index(&mut self, index: Option<Arc<IndexController>>) {
        self.index = index;
    }

    /// True while a folder replace, restore or batch write holds the root.
    pub fn mutation_pending(&self) -> bool {
        self.replace_mutation
    }

    pub(super) fn creation_node(&self, id: &str, directory: bool) -> Result<Node, FileError> {
        self.nodes
            .get(id)
            .filter(|node| node.is_directory == directory)
            .cloned()
            .ok_or_else(|| {
                FileError::new("workspaceNode", "registered node of matching type required")
            })
    }

    pub(super) fn creation_parent(&self, node: &Node) -> Result<(String, Node), FileError> {
        let relative = node.relative.parent().ok_or_else(paths::changed)?;
        let id = self
            .node_ids
            .get(relative)
            .ok_or_else(paths::changed)?
            .clone();
        let parent = self.creation_node(&id, true)?;
        if parent.chain
            != node.chain[..node.chain.len().checked_sub(1).ok_or_else(paths::changed)?]
        {
            return Err(paths::changed());
        }
        Ok((id, parent))
    }

    pub(super) fn register_created(&mut self, parent_id: &str, node: Node) -> WorkspaceEntry {
        // An older directory listing must not prune this newly registered, returned node.
        let revision = self.directory_requests.entry(parent_id.into()).or_default();
        *revision = revision.wrapping_add(1);
        let id = uuid::Uuid::new_v4().to_string();
        if let Some(previous) = self.node_ids.insert(node.relative.clone(), id.clone()) {
            self.nodes.remove(&previous);
        }
        let entry = WorkspaceEntry {
            id: id.clone(),
            name: node
                .relative
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            path: self
                .path
                .join(&node.relative)
                .to_string_lossy()
                .into_owned(),
            is_directory: false,
        };
        self.nodes.insert(id, node);
        entry
    }
}

#[derive(Default)]
pub struct Session {
    pub(super) picker_revision: u64,
    pub(super) workspace: Option<Workspace>,
    pub(super) records: RecordStore,
    pub(super) annotations: AnnotationStore,
    pub(super) restore_started: bool,
    pub(super) restore_warning: Option<FileError>,
    pub(super) trash_plan: Option<super::trash_models::TrashPlan>,
    states: HashMap<TypeId, Box<dyn Any + Send + Sync>>,
}

impl Session {
    /// App-wide state of a wrapping app's workspace feature (its registered
    /// runs), created on first use; it outlives workspace changes.
    pub fn state<T: Default + Send + Sync + 'static>(&mut self) -> &mut T {
        self.state_and_workspace().0
    }

    /// The feature's app-wide state together with the open workspace.
    pub fn state_and_workspace<T: Default + Send + Sync + 'static>(
        &mut self,
    ) -> (&mut T, Option<&mut Workspace>) {
        let state: &mut dyn Any = self
            .states
            .entry(TypeId::of::<T>())
            .or_insert_with(|| Box::new(T::default()))
            .as_mut();
        (
            state.downcast_mut().expect("session state type"),
            self.workspace.as_mut(),
        )
    }

    pub fn workspace(&self) -> Option<&Workspace> {
        self.workspace.as_ref()
    }

    pub fn workspace_mut(&mut self) -> Option<&mut Workspace> {
        self.workspace.as_mut()
    }

    pub(super) fn info(&self) -> Option<WorkspaceInfo> {
        self.workspace
            .as_ref()
            .map(|workspace| workspace.info.clone())
    }

    pub(super) fn path(&self, id: &str) -> Result<PathBuf, FileError> {
        self.workspace
            .as_ref()
            .filter(|workspace| workspace.info.id == id)
            .map(|workspace| workspace.path.clone())
            .ok_or_else(paths::changed)
    }
}

#[derive(Default)]
pub struct WorkspaceSessions(Mutex<Session>);

pub(super) struct Context {
    workspace_id: String,
    node_id: String,
    pub path: PathBuf,
    pub root: Arc<Dir>,
    pub identity: Identity,
    pub node: Node,
    request_revision: u64,
}

impl WorkspaceSessions {
    #[cfg(test)]
    pub fn load(path: PathBuf) -> Self {
        Self(Mutex::new(Session {
            records: RecordStore::load(path),
            ..Default::default()
        }))
    }

    pub fn load_with_annotations(path: PathBuf, directory: &Path) -> Self {
        Self(Mutex::new(Session {
            records: RecordStore::load(path),
            annotations: AnnotationStore::load(Some(directory)),
            ..Default::default()
        }))
    }

    pub fn lock(&self) -> Result<MutexGuard<'_, Session>, FileError> {
        self.0
            .lock()
            .map_err(|_| FileError::new("state", "workspace state unavailable"))
    }

    pub fn begin_pick(&self) -> Result<u64, FileError> {
        let mut session = self.lock()?;
        session.picker_revision = session.picker_revision.wrapping_add(1);
        session.restore_warning = None;
        Ok(session.picker_revision)
    }

    pub fn select(&self, revision: u64, path: &Path) -> Result<WorkspaceInfo, FileError> {
        self.install(revision, paths::selected_root(path)?)
    }

    pub(super) fn install(
        &self,
        revision: u64,
        prepared: (PathBuf, Dir, Identity),
    ) -> Result<WorkspaceInfo, FileError> {
        self.install_registered(revision, prepared, None)
    }

    pub(super) fn install_registered(
        &self,
        revision: u64,
        prepared: (PathBuf, Dir, Identity),
        record_id: Option<&str>,
    ) -> Result<WorkspaceInfo, FileError> {
        let (path, directory, identity) = prepared;
        let mut session = self.lock()?;
        if revision != session.picker_revision {
            return Err(paths::changed());
        }
        if record_id.is_some_and(|id| session.records.path_for_id(id).as_deref() != Some(&path)) {
            return Err(FileError::new(
                "workspaceRecordMissing",
                "workspace record is no longer registered",
            ));
        }
        paths::root_is_current(&path, identity)?;
        let record_id = session.records.remember(&path);
        let info = WorkspaceInfo {
            id: uuid::Uuid::new_v4().to_string(),
            root_id: uuid::Uuid::new_v4().to_string(),
            name: path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| path.to_string_lossy().into_owned()),
            path: path.to_string_lossy().into_owned(),
            record_id,
        };
        let node = Node {
            relative: PathBuf::new(),
            chain: vec![],
            is_directory: true,
        };
        if let Some(index) = session
            .workspace
            .as_ref()
            .and_then(|root| root.index.as_ref())
        {
            index.cancel();
        }
        session.workspace = Some(Workspace {
            info: info.clone(),
            path,
            root: Arc::new(directory),
            identity,
            annotation_bindings: HashMap::new(),
            annotation_paths: HashMap::new(),
            index: None,
            search: None,
            search_revision: 0,
            replace_preview: None,
            replace_revision: 0,
            replace_mutation: false,
            extensions: HashMap::new(),
            nodes: HashMap::from([(info.root_id.clone(), node)]),
            node_ids: HashMap::from([(PathBuf::new(), info.root_id.clone())]),
            directory_requests: HashMap::new(),
        });
        Ok(info)
    }

    pub fn close(&self, workspace_id: &str) -> Result<(), FileError> {
        self.close_optional(Some(workspace_id))
    }

    pub(super) fn close_optional(&self, workspace_id: Option<&str>) -> Result<(), FileError> {
        let mut session = self.lock()?;
        session.picker_revision = session.picker_revision.wrapping_add(1);
        session.restore_warning = None;
        match (session.info(), workspace_id) {
            (Some(info), Some(id)) if info.id == id => {}
            (_, None) => {}
            (None, Some(_)) => {
                return Err(FileError::new("workspaceMissing", "workspace is not open"))
            }
            _ => return Err(paths::changed()),
        }
        if let Some(index) = session
            .workspace
            .as_ref()
            .and_then(|root| root.index.as_ref())
        {
            index.cancel();
        }
        session.workspace = None;
        session.records.clear_last();
        Ok(())
    }

    pub(super) fn release(&self, workspace_id: &str) -> Result<(), FileError> {
        let mut session = self.lock()?;
        if session.info().is_some_and(|info| info.id == workspace_id) {
            if let Some(index) = session
                .workspace
                .as_ref()
                .and_then(|root| root.index.as_ref())
            {
                index.cancel();
            }
            session.workspace = None;
        }
        Ok(())
    }

    pub fn matching<'a>(
        session: &'a mut Session,
        workspace_id: &str,
    ) -> Result<&'a mut Workspace, FileError> {
        let workspace = session
            .workspace
            .as_mut()
            .ok_or_else(|| FileError::new("workspaceMissing", "workspace is not open"))?;
        if workspace.info.id != workspace_id {
            return Err(paths::changed());
        }
        Ok(workspace)
    }

    pub(super) fn context(
        &self,
        workspace_id: &str,
        node_id: &str,
        directory: bool,
    ) -> Result<Context, FileError> {
        let mut session = self.lock()?;
        let workspace = Self::matching(&mut session, workspace_id)?;
        let node = workspace
            .nodes
            .get(node_id)
            .filter(|node| node.is_directory == directory)
            .cloned()
            .ok_or_else(|| {
                FileError::new("workspaceNode", "registered node of matching type required")
            })?;
        let request_revision = if directory {
            let revision = workspace
                .directory_requests
                .entry(node_id.into())
                .or_default();
            *revision = revision.wrapping_add(1);
            *revision
        } else {
            0
        };
        Ok(Context {
            workspace_id: workspace_id.into(),
            node_id: node_id.into(),
            path: workspace.path.clone(),
            root: workspace.root.clone(),
            identity: workspace.identity,
            node,
            request_revision,
        })
    }

    pub(super) fn current<'a>(
        session: &'a mut Session,
        context: &Context,
    ) -> Result<&'a mut Workspace, FileError> {
        let workspace = Self::matching(session, &context.workspace_id)?;
        if workspace.nodes.get(&context.node_id) != Some(&context.node)
            || (context.node.is_directory
                && workspace.directory_requests.get(&context.node_id)
                    != Some(&context.request_revision))
        {
            return Err(paths::changed());
        }
        Ok(workspace)
    }

    pub(super) fn list_directory(
        &self,
        workspace_id: &str,
        directory_id: &str,
        visible_count: usize,
        locale: Option<&str>,
    ) -> Result<DirectoryResult, FileError> {
        self.list_before_commit(workspace_id, directory_id, visible_count, locale, || {})
    }

    fn list_before_commit(
        &self,
        workspace_id: &str,
        directory_id: &str,
        visible_count: usize,
        locale: Option<&str>,
        before_commit: impl FnOnce(),
    ) -> Result<DirectoryResult, FileError> {
        let visible_count = tree::page_count(visible_count)?;
        let context = self.context(workspace_id, directory_id, true)?;
        paths::root_is_current(&context.path, context.identity)?;
        let directory = paths::open_directory(&context.root, &context.node)?;
        let listed = tree::list(&directory, &context.node, locale)?;
        paths::root_is_current(&context.path, context.identity)?;
        let current_directory = paths::open_directory(&context.root, &context.node)?;
        // A displayed entry may have been replaced while its neighbours were being enumerated.
        for entry in listed.iter().take(visible_count) {
            let last = entry.node.chain.last().ok_or_else(paths::changed)?;
            let metadata = current_directory.symlink_metadata(&last.0)?;
            paths::reject_link(&metadata)?;
            if Identity::of(&metadata) != last.1
                || metadata.is_dir() != entry.node.is_directory
                || (!entry.node.is_directory && !metadata.is_file())
            {
                return Err(paths::changed());
            }
        }
        before_commit();
        let mut session = self.lock()?;
        let workspace = Self::current(&mut session, &context)?;
        let depth = context.node.chain.len();
        let children: HashMap<_, _> = listed
            .iter()
            .filter_map(|entry| entry.node.chain.last().cloned())
            .collect();
        workspace.nodes.retain(|_, node| {
            if node.chain.len() <= depth || !node.relative.starts_with(&context.node.relative) {
                return true;
            }
            let (name, identity) = &node.chain[depth];
            children.get(name) == Some(identity)
        });
        workspace
            .node_ids
            .retain(|_, id| workspace.nodes.contains_key(id));
        workspace
            .directory_requests
            .retain(|id, _| workspace.nodes.contains_key(id));
        let total = listed.len();
        let mut entries = Vec::with_capacity(total.min(visible_count));
        for entry in listed.into_iter().take(visible_count) {
            let id = workspace
                .node_ids
                .entry(entry.node.relative.clone())
                .or_insert_with(|| uuid::Uuid::new_v4().to_string())
                .clone();
            let path = workspace.path.join(&entry.node.relative);
            entries.push(WorkspaceEntry {
                id: id.clone(),
                name: entry.name,
                path: path.to_string_lossy().into_owned(),
                is_directory: entry.node.is_directory,
            });
            workspace.nodes.insert(id, entry.node);
        }
        Ok(DirectoryResult {
            directory_id: directory_id.into(),
            entries,
            has_more: total > visible_count,
            visible_count,
            total,
        })
    }

    pub(super) fn open_file(
        &self,
        documents: &FileSessions,
        workspace_id: &str,
        node_id: &str,
    ) -> Result<DocumentFile, FileError> {
        self.open_before_register(documents, workspace_id, node_id, || {})
    }

    pub(super) fn reveal_directory_target(
        &self,
        workspace_id: &str,
        directory_id: &str,
        target: &Path,
        requested_count: usize,
        locale: Option<&str>,
    ) -> Result<(DirectoryResult, String), FileError> {
        let context = self.context(workspace_id, directory_id, true)?;
        paths::root_is_current(&context.path, context.identity)?;
        let directory = paths::open_directory(&context.root, &context.node)?;
        let listed = tree::list(&directory, &context.node, locale)?;
        let position = listed
            .iter()
            .position(|entry| entry.node.relative == target)
            .ok_or_else(|| {
                FileError::new(
                    "workspaceFileMissing",
                    "target is not included in the file tree",
                )
            })?;
        let count = tree::page_count(requested_count.max(position + 1))?;
        let page = self.list_directory(workspace_id, directory_id, count, locale)?;
        let mut session = self.lock()?;
        let root = Self::matching(&mut session, workspace_id)?;
        let target_id = root
            .node_ids
            .get(target)
            .filter(|id| page.entries.iter().any(|entry| &entry.id == *id))
            .cloned()
            .ok_or_else(paths::changed)?;
        Ok((page, target_id))
    }

    pub(super) fn registered_directory_counts(
        &self,
        workspace_id: &str,
        counts: &[super::index_models::RequestedCount],
    ) -> Result<HashMap<String, usize>, FileError> {
        let mut session = self.lock()?;
        let root = Self::matching(&mut session, workspace_id)?;
        let mut result: HashMap<String, usize> = HashMap::new();
        for count in counts {
            if root
                .nodes
                .get(&count.directory_id)
                .is_some_and(|node| node.is_directory)
            {
                let current = result.entry(count.directory_id.clone()).or_default();
                *current = (*current).max(tree::page_count(count.visible_count)?);
            }
        }
        Ok(result)
    }

    fn open_before_register(
        &self,
        documents: &FileSessions,
        workspace_id: &str,
        node_id: &str,
        before_register: impl FnOnce(),
    ) -> Result<DocumentFile, FileError> {
        let context = self.context(workspace_id, node_id, false)?;
        paths::root_is_current(&context.path, context.identity)?;
        let path = context.path.join(&context.node.relative);
        let (record, text) = paths::with_verified_file(
            &context.root,
            &context.node,
            || {},
            |file| crate::files::stream::from_file(path, file.try_clone()?.into_std(), None),
        )?;
        paths::root_is_current(&context.path, context.identity)?;
        before_register();
        let mut session = self.lock()?;
        Self::current(&mut session, &context)?;
        // Close/switch cannot race registration; they never release a registered document.
        opened::register(documents, record, text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newer_directory_request_rejects_old_result_without_changing_its_node_ids() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("file"), "text").unwrap();
        let state = WorkspaceSessions::default();
        let root = state
            .select(state.begin_pick().unwrap(), folder.path())
            .unwrap();
        let mut newest = None;
        let stale = state.list_before_commit(&root.id, &root.root_id, 200, None, || {
            newest = Some(
                state
                    .list_directory(&root.id, &root.root_id, 400, None)
                    .unwrap(),
            );
        });
        assert_eq!(stale.unwrap_err().code, "workspaceChanged");
        let newest = newest.unwrap();
        let current = state
            .list_directory(&root.id, &root.root_id, 400, None)
            .unwrap();
        assert_eq!(newest.entries[0].id, current.entries[0].id);
    }

    #[test]
    fn close_or_switch_rejects_late_directory_and_file_results_without_document_registration() {
        let folder = tempfile::tempdir().unwrap();
        let next = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("file"), "text").unwrap();
        for switch in [false, true] {
            let state = WorkspaceSessions::default();
            let documents = FileSessions::default();
            let root = state
                .select(state.begin_pick().unwrap(), folder.path())
                .unwrap();
            let node = state
                .list_directory(&root.id, &root.root_id, 200, None)
                .unwrap()
                .entries
                .remove(0);
            let result = state.open_before_register(&documents, &root.id, &node.id, || {
                if switch {
                    state
                        .select(state.begin_pick().unwrap(), next.path())
                        .unwrap();
                } else {
                    state.close(&root.id).unwrap();
                }
            });
            assert!(result.is_err());
            assert!(documents.0.lock().unwrap().is_empty());
            let root = state
                .select(state.begin_pick().unwrap(), folder.path())
                .unwrap();
            let result = state.list_before_commit(&root.id, &root.root_id, 200, None, || {
                if switch {
                    state
                        .select(state.begin_pick().unwrap(), next.path())
                        .unwrap();
                } else {
                    state.close(&root.id).unwrap();
                }
            });
            assert!(result.is_err());
        }
    }
}
