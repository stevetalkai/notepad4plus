// Source: fixed main de52d696 BatchBackupStore / WorkspaceManager: all original
// backups precede the first workspace write. This store never writes a source.
use super::{
    paths::{self, Identity, Node},
    replace_backup_models::{
        BackupError, BackupFileState, ReplaceBackupFile, ReplaceBackupRecord, RestoreFileState,
        BACKUP_SCHEMA_VERSION, RETENTION_MILLIS,
    },
    replace_history_active::ActiveRunGuard,
    replace_native_path::{NativePath, StoredNode},
    replace_plan::ReplacePlan,
    replace_write_platform::temp_options,
    search_read::{cancelled, read_search_bytes, verify_scope},
    search_scope::SearchScope,
};
use crate::files::{FileError, MAX_FILE_BYTES};
use cap_fs_ext::DirExt;
use cap_std::fs::Dir;
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    io::Write,
    path::{Component, Path, PathBuf},
    sync::{atomic::AtomicBool, Arc},
    time::{SystemTime, UNIX_EPOCH},
};

pub struct ReplaceBackupStore {
    pub path: PathBuf,
}

pub struct PreparedReplaceRun {
    pub directory: PathBuf,
    pub record: ReplaceBackupRecord,
    pub(super) store_path: PathBuf,
    pub store: Arc<Dir>,
    pub(super) store_identity: Identity,
    pub(super) run_node: Node,
    pub(super) manifest_stamp: Option<(Identity, String)>,
    pub(super) _active: ActiveRunGuard,
}

impl PreparedReplaceRun {
    /// A run in a newly created directory of the store (named after the
    /// record's ID), kept while `active` is held; `persist_record` writes it.
    pub fn new(
        store_path: PathBuf,
        store: Arc<Dir>,
        store_identity: Identity,
        run_node: Node,
        active: ActiveRunGuard,
        record: ReplaceBackupRecord,
    ) -> Self {
        Self {
            directory: store_path.join(&record.id),
            record,
            store_path,
            store,
            store_identity,
            run_node,
            manifest_stamp: None,
            _active: active,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum BackupStage {
    BeforeFile(usize),
    AfterFile(usize),
    BeforePreparedManifest,
}

impl ReplaceBackupStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub(super) fn prepare(
        &self,
        plan: &ReplacePlan,
        cancel: &AtomicBool,
    ) -> Result<PreparedReplaceRun, FileError> {
        self.prepare_inner(plan, cancel, |_, _| {})
    }

    #[cfg(test)]
    pub(super) fn prepare_with_hook(
        &self,
        plan: &ReplacePlan,
        cancel: &AtomicBool,
        hook: impl FnMut(BackupStage, &Path),
    ) -> Result<PreparedReplaceRun, FileError> {
        self.prepare_inner(plan, cancel, hook)
    }

    fn prepare_inner(
        &self,
        plan: &ReplacePlan,
        cancel: &AtomicBool,
        mut hook: impl FnMut(BackupStage, &Path),
    ) -> Result<PreparedReplaceRun, FileError> {
        cancelled(cancel)?;
        if plan.info.replacement.len() as u64 > MAX_FILE_BYTES {
            return Err(FileError::new(
                "workspaceReplaceOutputTooLarge",
                "replacement exceeds file limit",
            ));
        }
        verify_scope(&plan.scope)?;
        let (store, store_identity) = open_store(&self.path, true, Some(plan.scope.root_identity))?;
        let store = Arc::new(store);
        let (id, active) = loop {
            let id = uuid::Uuid::new_v4().to_string();
            let active = ActiveRunGuard::acquire(store_identity, &id)?;
            match store.create_dir(&id) {
                Ok(()) => break (id, active),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(backup_error(error)),
            }
        };
        let run_node = paths::resolve_node(&store, Path::new(&id))?;
        let run_dir = paths::open_directory(&store, &run_node)?;
        run_dir.create_dir("files").map_err(backup_error)?;
        let files_node = paths::resolve_node(&store, &run_node.relative.join("files"))?;
        let created = now()?;
        let total_matches = plan
            .files
            .iter()
            .try_fold(0_usize, |count, file| {
                count.checked_add(file.summary.match_count)
            })
            .ok_or_else(|| corrupt("match count overflow"))?;
        let mut run = PreparedReplaceRun {
            directory: self.path.join(&id),
            store_path: self.path.clone(),
            store,
            store_identity,
            run_node: run_node.clone(),
            manifest_stamp: None,
            _active: active,
            record: ReplaceBackupRecord {
                schema_version: BACKUP_SCHEMA_VERSION,
                operation_kind: "workspaceReplace".into(),
                id,
                preview_id: plan.info.preview_id.clone(),
                root_native_path: NativePath::from_path(&plan.scope.root_path),
                root_identity: plan.scope.root_identity,
                scope_node: StoredNode::from_node(&plan.scope.node),
                query: plan.info.query.clone(),
                replacement_sha256: digest(plan.info.replacement.as_bytes()),
                replacement_size_bytes: plan.info.replacement.len() as u64,
                replacement_node: None,
                match_case: plan.info.match_case,
                whole_word: plan.info.whole_word,
                is_regex: plan.info.is_regex,
                created_at_millis: created,
                finished_at_millis: None,
                expires_at_millis: created.saturating_add(RETENTION_MILLIS),
                planned_file_count: plan.files.len(),
                total_matches,
                modified_count: 0,
                prepared: false,
                finished: false,
                cancelled: false,
                error: None,
                files: vec![],
                storage_identity: Some(store_identity),
                run_node: Some(StoredNode::from_node(&run_node)),
                files_node: Some(StoredNode::from_node(&files_node)),
                cleanup_intent: None,
                batch: None,
                batch_report: None,
            },
        };
        run.persist_record(run.record.clone())?;
        let result: Result<(), FileError> = (|| {
            let node = run.save_replacement(plan.info.replacement.as_bytes(), cancel)?;
            let mut next = run.record.clone();
            next.replacement_node = Some(node);
            run.persist_record(next)?;
            let mut unique = HashSet::new();
            for (index, planned) in plan.files.iter().enumerate() {
                hook(BackupStage::BeforeFile(index), &run.directory);
                cancelled(cancel)?;
                if !unique.insert(planned.node.relative.clone()) {
                    return Err(corrupt("duplicate planned path"));
                }
                let mut file = ReplaceBackupFile {
                    id: uuid::Uuid::new_v4().to_string(),
                    relative_path: NativePath::from_path(&planned.node.relative),
                    original_node: StoredNode::from_node(&planned.node),
                    backup_node: None,
                    raw_sha256: planned.raw_sha256.clone(),
                    backup_sha256: planned.raw_sha256.clone(),
                    size_bytes: 0,
                    match_count: planned.summary.match_count,
                    changed: planned.summary.changed,
                    state: BackupFileState::BackedUp,
                    intended_node: None,
                    written_node: None,
                    new_sha256: None,
                    error: None,
                    restore_state: RestoreFileState::None,
                    restored_at_millis: None,
                    restore_intended_node: None,
                    restore_sha256: None,
                    restored_node: None,
                    restore_error: None,
                };
                let backed_up: Result<(), FileError> = (|| {
                    let raw =
                        read_search_bytes(&plan.scope, &planned.node, cancel).map_err(|error| {
                            if error.code == "workspaceSearchCancelled" {
                                error
                            } else {
                                FileError::new(
                                    "workspaceReplaceChanged",
                                    planned.summary.relative_path.clone(),
                                )
                            }
                        })?;
                    if raw.raw_sha256 != planned.raw_sha256 {
                        return Err(FileError::new(
                            "workspaceReplaceChanged",
                            planned.summary.relative_path.clone(),
                        ));
                    }
                    file.size_bytes = raw.bytes.len() as u64;
                    run.verify_location()?;
                    let files_node =
                        paths::resolve_node(&run.store, &run.run_node.relative.join("files"))?;
                    if run.record.files_node.as_ref() != Some(&StoredNode::from_node(&files_node)) {
                        return Err(corrupt("backup files directory changed before writing"));
                    }
                    let directory = paths::open_directory(&run.store, &files_node)?;
                    let name = format!("{}.bin", file.id);
                    let mut backup = directory
                        .open_with(&name, &temp_options())
                        .map_err(backup_error)?;
                    for chunk in raw.bytes.chunks(64 * 1024) {
                        cancelled(cancel)?;
                        backup.write_all(chunk).map_err(backup_error)?;
                    }
                    backup.sync_all().map_err(backup_error)?;
                    cancelled(cancel)?;
                    let backup_node =
                        paths::file_node(&run.store, &files_node.relative.join(&name))?;
                    if Identity::of(&backup.metadata()?)
                        != backup_node
                            .chain
                            .last()
                            .ok_or_else(|| corrupt("missing backup identity"))?
                            .1
                    {
                        return Err(corrupt("backup replaced during writing"));
                    }
                    file.backup_node = Some(StoredNode::from_node(&backup_node));
                    run.verify_location()?;
                    Ok(())
                })();
                if let Err(error) = &backed_up {
                    file.state = BackupFileState::Failed;
                    file.error = Some(BackupError::from(error));
                }
                let mut next = run.record.clone();
                next.files.push(file);
                run.persist_record(next)?;
                backed_up?;
                hook(BackupStage::AfterFile(index), &run.directory);
                cancelled(cancel)?;
            }
            // The files copied early in the backup phase may have changed since.
            // This still writes no sources; each actual commit must recheck too.
            plan.validate(cancel, |_| {})?;
            for index in 0..run.record.files.len() {
                cancelled(cancel)?;
                run.file_bytes_with_cancel(index, cancel)?;
            }
            run.verify_replacement(cancel)?;
            hook(BackupStage::BeforePreparedManifest, &run.directory);
            cancelled(cancel)?;
            let mut next = run.record.clone();
            next.prepared = true;
            run.persist_record(next)?;
            cancelled(cancel)?;
            Ok(())
        })();
        if let Err(error) = result {
            // A failed preparation is diagnostic history, never a write permit.
            // If even its manifest cannot be saved, preserve the existing files
            // and report both errors; do not hide an incomplete backup as ready.
            run.record.prepared = false;
            if let Err(persist_error) =
                run.finish(error.code == "workspaceSearchCancelled", Some(&error))
            {
                return Err(FileError::new(
                    "workspaceReplaceBackup",
                    format!(
                        "{}; diagnostic manifest: {}",
                        error.detail, persist_error.detail
                    ),
                ));
            }
            return Err(error);
        }
        Ok(run)
    }

    #[cfg(any(test, feature = "test-support"))]
    pub fn load_record(&self, run_id: &str) -> Result<ReplaceBackupRecord, FileError> {
        if !valid_id(run_id) {
            return Err(corrupt("invalid run identifier"));
        }
        let (store, _) = open_store(&self.path, false, None)?;
        let node = paths::resolve_node(&store, Path::new(run_id))?;
        let directory = paths::open_directory(&store, &node)?;
        super::replace_backup_manifest::read_record(&directory, run_id)
    }
}

impl PreparedReplaceRun {
    pub fn verify_location(&self) -> Result<Dir, FileError> {
        paths::root_is_current(&self.store_path, self.store_identity)?;
        if Identity::of(&self.store.dir_metadata()?) != self.store_identity {
            return Err(corrupt("backup root changed"));
        }
        paths::open_directory(&self.store, &self.run_node)
    }

    pub fn file_bytes(&self, index: usize) -> Result<Vec<u8>, FileError> {
        self.file_bytes_with_cancel(index, &AtomicBool::new(false))
    }

    pub fn file_bytes_with_cancel(
        &self,
        index: usize,
        cancel: &AtomicBool,
    ) -> Result<Vec<u8>, FileError> {
        cancelled(cancel)?;
        self.verify_location()?;
        let file = self
            .record
            .files
            .get(index)
            .ok_or_else(|| corrupt("unknown backup file"))?;
        let node = file
            .backup_node
            .as_ref()
            .ok_or_else(|| corrupt("backup file unavailable"))?
            .to_node()?;
        let scope = SearchScope {
            workspace_id: self.record.id.clone(),
            directory_id: self.record.id.clone(),
            name: "replacement backup".into(),
            path: self.directory.to_string_lossy().into_owned(),
            relative_root: self.run_node.relative.clone(),
            root_path: self.store_path.clone(),
            root: self.store.clone(),
            root_identity: self.store_identity,
            node: self.run_node.clone(),
        };
        let (bytes, digest) = if self.record.operation_kind == "batchScript" {
            let raw =
                super::batch_read::read_batch_bytes(&scope, &node, cancel).map_err(|error| {
                    if error.code == "scriptCancelled" {
                        FileError::new("workspaceSearchCancelled", "history read cancelled")
                    } else {
                        error
                    }
                })?;
            (raw.bytes, raw.raw_sha256)
        } else {
            let raw = read_search_bytes(&scope, &node, cancel)?;
            (raw.bytes, raw.raw_sha256)
        };
        if bytes.len() as u64 != file.size_bytes
            || digest != file.raw_sha256
            || digest != file.backup_sha256
        {
            return Err(corrupt("backup byte digest differs from original"));
        }
        Ok(bytes)
    }

    pub fn mark_write_intent(
        &mut self,
        index: usize,
        new_node: &Node,
        new_sha256: &str,
    ) -> Result<(), FileError> {
        let mut next = self.mutable_record()?;
        let file = next
            .files
            .get_mut(index)
            .ok_or_else(|| corrupt("unknown backup file"))?;
        if file.state != BackupFileState::BackedUp {
            return Err(corrupt("backup is not ready for writing"));
        }
        check_new_node(file, new_node, new_sha256)?;
        file.state = BackupFileState::Writing;
        file.intended_node = Some(StoredNode::from_node(new_node));
        file.new_sha256 = Some(new_sha256.to_owned());
        self.persist_record(next)
    }

    pub fn mark_written(
        &mut self,
        index: usize,
        node: &Node,
        new_sha256: &str,
    ) -> Result<(), FileError> {
        let mut next = self.mutable_record()?;
        let file = next
            .files
            .get_mut(index)
            .ok_or_else(|| corrupt("unknown backup file"))?;
        check_new_node(file, node, new_sha256)?;
        if file.state != BackupFileState::Writing
            || file.intended_node.as_ref() != Some(&StoredNode::from_node(node))
            || file.new_sha256.as_deref() != Some(new_sha256)
        {
            return Err(corrupt("written file differs from persisted intent"));
        }
        file.state = BackupFileState::Written;
        file.written_node = Some(StoredNode::from_node(node));
        next.modified_count = next
            .files
            .iter()
            .filter(|file| file.state == BackupFileState::Written)
            .count();
        self.persist_record(next)
    }

    pub fn mark_failed(
        &mut self,
        index: usize,
        error: &FileError,
        uncertain: bool,
    ) -> Result<(), FileError> {
        let mut next = self.mutable_record()?;
        let file = next
            .files
            .get_mut(index)
            .ok_or_else(|| corrupt("unknown backup file"))?;
        let allowed = matches!(
            file.state,
            BackupFileState::BackedUp | BackupFileState::Writing
        ) || (uncertain && file.state == BackupFileState::Written);
        if !allowed {
            return Err(corrupt("invalid failure transition"));
        }
        file.state = if uncertain {
            BackupFileState::Uncertain
        } else {
            BackupFileState::Failed
        };
        file.error = Some(BackupError::from(error));
        next.modified_count = next
            .files
            .iter()
            .filter(|file| file.state == BackupFileState::Written)
            .count();
        self.persist_record(next)
    }

    pub fn finish(
        &mut self,
        was_cancelled: bool,
        error: Option<&FileError>,
    ) -> Result<(), FileError> {
        let mut next = self.record.clone();
        if next.finished {
            return Err(corrupt("run already finished"));
        }
        let finished = now()?;
        next.finished = true;
        next.cancelled = was_cancelled;
        next.error = error.map(BackupError::from);
        next.finished_at_millis = Some(finished);
        next.expires_at_millis = finished.saturating_add(RETENTION_MILLIS);
        self.persist_record(next)
    }

    fn mutable_record(&self) -> Result<ReplaceBackupRecord, FileError> {
        if !self.record.prepared || self.record.finished {
            return Err(corrupt("prepared unfinished run required"));
        }
        Ok(self.record.clone())
    }
}

pub(super) fn check_new_node(
    file: &ReplaceBackupFile,
    node: &Node,
    sha256: &str,
) -> Result<(), FileError> {
    let original = file.original_node.to_node()?;
    let stored = StoredNode::from_node(node).to_node()?;
    let ancestor_count = original.chain.len().saturating_sub(1);
    if !valid_digest(sha256)
        || stored.is_directory
        || stored.relative != original.relative
        || stored.chain.len() != original.chain.len()
        || stored.chain[..ancestor_count] != original.chain[..ancestor_count]
    {
        return Err(corrupt("new node is outside the backed-up destination"));
    }
    Ok(())
}

pub use super::replace_backup_validation::validate_record;

pub fn open_store(
    path: &Path,
    create: bool,
    forbidden: Option<Identity>,
) -> Result<(Dir, Identity), FileError> {
    if !path.is_absolute() {
        return Err(backup_error("absolute backup root required"));
    }
    let mut anchor = PathBuf::new();
    let mut names = vec![];
    for component in path.components() {
        match component {
            Component::Prefix(_) | Component::RootDir => anchor.push(component.as_os_str()),
            Component::Normal(name) => names.push(name),
            _ => return Err(backup_error("normal backup path components required")),
        }
    }
    let mut directory =
        Dir::open_ambient_dir(&anchor, cap_std::ambient_authority()).map_err(backup_error)?;
    for name in names {
        if forbidden == Some(Identity::of(&directory.dir_metadata()?)) {
            return Err(backup_error("backup storage must be outside workspace"));
        }
        let metadata = match directory.symlink_metadata(name) {
            Ok(metadata) => metadata,
            Err(error) if create && error.kind() == std::io::ErrorKind::NotFound => {
                match directory.create_dir(name) {
                    Ok(()) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
                    Err(error) => return Err(backup_error(error)),
                }
                directory.symlink_metadata(name)?
            }
            Err(error) => return Err(backup_error(error)),
        };
        paths::reject_link(&metadata)?;
        if !metadata.is_dir() {
            return Err(backup_error("ordinary backup directory required"));
        }
        let next = directory.open_dir_nofollow(name)?;
        if Identity::of(&next.dir_metadata()?) != Identity::of(&metadata) {
            return Err(corrupt("backup parent changed"));
        }
        directory = next;
    }
    let identity = Identity::of(&directory.dir_metadata()?);
    if forbidden == Some(identity) {
        return Err(backup_error("backup storage must be outside workspace"));
    }
    paths::root_is_current(path, identity)?;
    Ok((directory, identity))
}

pub fn now() -> Result<u64, FileError> {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(backup_error)?
        .as_millis();
    u64::try_from(millis).map_err(backup_error)
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub fn valid_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id)
}
pub(super) fn valid_digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}
pub fn corrupt(detail: impl Into<String>) -> FileError {
    FileError::new("workspaceReplaceBackupCorrupt", detail)
}
pub fn backup_error(error: impl std::fmt::Display) -> FileError {
    FileError::new("workspaceReplaceBackup", error.to_string())
}
