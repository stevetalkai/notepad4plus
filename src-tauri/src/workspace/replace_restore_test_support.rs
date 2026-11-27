use crate::files::{
    commands::{save_to_path, SaveRequest},
    snapshots::{FileSnapshots, SnapshotStore},
    DocumentFile, FileError, FileSessions,
};
use crate::workspace::{
    paths::{self, Node},
    replace_backup_store::{PreparedReplaceRun, ReplaceBackupStore},
    replace_models::{ReplacePreviewFile, ReplacePreviewInfo},
    replace_plan::{ReplacePlan, ReplacePlannedFile},
    replace_write::write_replacement,
    search_models::SearchScopeInfo,
    search_read::read_search_file,
    search_scope::SearchScope,
};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{atomic::AtomicBool, Arc, Mutex},
};

pub struct Fixture {
    pub owner: tempfile::TempDir,
    pub scope: SearchScope,
    pub run: PreparedReplaceRun,
    pub files: FileSessions,
    pub store: ReplaceBackupStore,
}

impl Fixture {
    pub fn new(entries: &[(&str, &[u8])]) -> Self {
        Self::with_output(entries, b"done")
    }

    pub fn with_output(entries: &[(&str, &[u8])], output: &[u8]) -> Self {
        let names: Vec<_> = entries
            .iter()
            .map(|(name, bytes)| (PathBuf::from(name), *bytes))
            .collect();
        Self::with_native_names(Path::new("workspace"), &names, output)
    }

    pub fn with_native_names(
        root_name: &Path,
        entries: &[(PathBuf, &[u8])],
        output: &[u8],
    ) -> Self {
        let owner = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let root_path = owner.path().join(root_name);
        fs::create_dir(&root_path).unwrap();
        for (name, bytes) in entries {
            let path = root_path.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, bytes).unwrap();
        }
        let (root_path, root, root_identity) = paths::selected_root(&root_path).unwrap();
        let scope = SearchScope {
            workspace_id: "restore-workspace".into(),
            directory_id: "restore-root".into(),
            name: "workspace".into(),
            path: root_path.to_string_lossy().into_owned(),
            relative_root: PathBuf::new(),
            root_path,
            root: Arc::new(root),
            root_identity,
            node: Node {
                relative: PathBuf::new(),
                chain: vec![],
                is_directory: true,
            },
        };
        let cancel = AtomicBool::new(false);
        let files = entries
            .iter()
            .map(|(relative, _)| {
                let node = paths::file_node(&scope.root, relative).unwrap();
                let read = read_search_file(&scope, &node, &cancel).unwrap();
                ReplacePlannedFile {
                    node,
                    raw_sha256: read.raw_sha256,
                    summary: ReplacePreviewFile {
                        id: uuid::Uuid::new_v4().to_string(),
                        file_name: relative.file_name().unwrap().to_string_lossy().into_owned(),
                        path: scope
                            .root_path
                            .join(relative)
                            .to_string_lossy()
                            .into_owned(),
                        relative_path: relative.to_string_lossy().into_owned(),
                        match_count: 1,
                        changed: true,
                    },
                }
            })
            .collect();
        let plan = ReplacePlan {
            info: ReplacePreviewInfo {
                workspace_id: scope.workspace_id.clone(),
                preview_id: uuid::Uuid::new_v4().to_string(),
                scope: SearchScopeInfo {
                    directory_id: scope.directory_id.clone(),
                    name: scope.name.clone(),
                    path: scope.path.clone(),
                },
                query: "hit".into(),
                replacement: "done".into(),
                match_case: true,
                whole_word: false,
                is_regex: false,
            },
            scope: scope.clone(),
            files,
        };
        let store = ReplaceBackupStore::new(owner.path().join("backups"));
        let mut run = store.prepare(&plan, &cancel).unwrap();
        for (index, file) in plan.files.iter().enumerate() {
            let write = write_replacement(
                &scope,
                &file.node,
                &file.raw_sha256,
                output,
                &cancel,
                |node, hash| run.mark_write_intent(index, node, hash),
            )
            .unwrap();
            run.mark_written(index, &write.node, &write.raw_sha256)
                .unwrap();
        }
        run.finish(false, None).unwrap();
        Self {
            owner,
            scope,
            run,
            files: FileSessions::default(),
            store,
        }
    }

    pub fn path(&self, name: impl AsRef<Path>) -> PathBuf {
        self.scope.root_path.join(name)
    }
    pub fn backup(&self, index: usize) -> PathBuf {
        self.run
            .directory
            .join("files")
            .join(format!("{}.bin", self.run.record.files[index].id))
    }
    pub fn saved_request(&self, doc: &DocumentFile) -> Result<(), FileError> {
        let snapshots = FileSnapshots(Mutex::new(SnapshotStore::load(
            self.owner.path().join("Snapshots"),
            self.owner.path().join("preferences.json"),
        )));
        let request: SaveRequest = serde_json::from_value(serde_json::json!({
            "id": doc.id, "text": "queued edit", "name": doc.name, "encoding": "utf-8",
            "version": doc.version, "saveAs": false,
        }))
        .unwrap();
        save_to_path(
            &self.files,
            &snapshots,
            request,
            Some(PathBuf::from(&doc.path)),
            false,
        )
        .map(|_| ())
    }
}
