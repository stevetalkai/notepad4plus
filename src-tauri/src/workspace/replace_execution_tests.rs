use super::{
    replace_backup_store::ReplaceBackupStore,
    replace_execute::ExecutionStage,
    replace_models::{ReplacePreviewInfo, ReplacePreviewRequest, ReplacePreviewSession},
    search_models::SearchRequest,
    tests::select,
    WorkspaceSessions,
};
use crate::files::{disk_state::DiskState, opened, FileSessions};
use std::{fs, path::PathBuf};

struct Fixture {
    owner: tempfile::TempDir,
    state: WorkspaceSessions,
    root: super::session::WorkspaceInfo,
    files: FileSessions,
    disk: DiskState,
}

impl Fixture {
    fn new() -> Self {
        let owner = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        fs::create_dir(owner.path().join("workspace")).unwrap();
        let state = WorkspaceSessions::default();
        let root = select(&state, &owner.path().join("workspace"));
        Self {
            owner,
            state,
            root,
            files: FileSessions::default(),
            disk: DiskState::default(),
        }
    }
    fn path(&self, name: &str) -> PathBuf {
        self.owner.path().join("workspace").join(name)
    }
    fn backup(&self) -> ReplaceBackupStore {
        ReplaceBackupStore::new(self.owner.path().join("BatchBackups"))
    }
    fn write(&self, name: &str, bytes: impl AsRef<[u8]>) {
        let path = self.path(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }
    fn session(&self, info: &ReplacePreviewInfo) -> ReplacePreviewSession {
        ReplacePreviewSession {
            workspace_id: info.workspace_id.clone(),
            preview_id: info.preview_id.clone(),
        }
    }
    fn start(&self, replacement: &str) -> ReplacePreviewInfo {
        let mut search = SearchRequest::fixture("hit");
        search.workspace_id = self.root.id.clone();
        search.directory_id = self.root.root_id.clone();
        self.state
            .start_replace_preview(ReplacePreviewRequest {
                search,
                replacement: replacement.into(),
            })
            .unwrap()
    }
    fn complete(&self, info: &ReplacePreviewInfo) {
        loop {
            let update = self.state.replace_preview_page(self.session(info)).unwrap();
            assert!(update.error.is_none());
            if update.finished {
                break;
            }
        }
        self.state
            .validate_replace_preview(self.session(info))
            .unwrap();
    }
    fn execute(
        &self,
        info: &ReplacePreviewInfo,
        hook: impl FnMut(ExecutionStage),
    ) -> super::replace_execution_models::ReplaceExecutionResult {
        self.state
            .execute_replace(
                self.session(info),
                &self.backup(),
                &self.files,
                &self.disk,
                hook,
            )
            .unwrap()
    }
}

#[test]
fn full_batch_backups_exist_before_any_original_is_written() {
    let f = Fixture::new();
    f.write("one.txt", b"\xef\xbb\xbfhit\r\n");
    f.write("sub/two.txt", [0xff, 0xfe, b'h', 0, b'i', 0, b't', 0]);
    let info = f.start("done");
    f.complete(&info);
    let mut saw_backups = false;
    let result = f.execute(&info, |stage| {
        if stage == ExecutionStage::AfterBackup {
            assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"\xef\xbb\xbfhit\r\n");
            assert_eq!(
                fs::read(f.path("sub/two.txt")).unwrap(),
                [0xff, 0xfe, b'h', 0, b'i', 0, b't', 0]
            );
            let mut bytes = vec![];
            collect_backup_bytes(&f.owner.path().join("BatchBackups"), &mut bytes);
            bytes.sort();
            let mut expected = vec![
                b"\xef\xbb\xbfhit\r\n".to_vec(),
                vec![0xff, 0xfe, b'h', 0, b'i', 0, b't', 0],
            ];
            expected.sort();
            assert_eq!(bytes, expected);
            saw_backups = true;
        }
    });
    assert!(saw_backups && result.history_saved);
    assert!(result.error.is_none());
    assert_eq!((result.written_files.len(), result.written_matches), (2, 2));
    assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"done\r\n");
    assert_eq!(fs::read(f.path("sub/two.txt")).unwrap(), b"done");
    let record = f
        .backup()
        .load_record(result.run_id.as_deref().unwrap())
        .unwrap();
    assert!(record.prepared && record.finished);
    assert_eq!(record.modified_count, 2);
    assert_eq!(record.files.len(), 2);
}

fn collect_backup_bytes(path: &std::path::Path, bytes: &mut Vec<Vec<u8>>) {
    for entry in fs::read_dir(path).unwrap() {
        let entry = entry.unwrap();
        if entry.file_type().unwrap().is_dir() {
            collect_backup_bytes(&entry.path(), bytes);
        } else if entry.path().extension().is_some_and(|ext| ext == "bin") {
            bytes.push(fs::read(entry.path()).unwrap());
        }
    }
}

#[test]
fn failure_to_create_batch_backup_is_reported_without_history_or_original_writes() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    fs::write(f.owner.path().join("BatchBackups"), b"not a directory").unwrap();
    let info = f.start("done");
    f.complete(&info);
    let result = f.execute(&info, |_| {});
    assert!(result.error.is_some() && !result.history_saved && result.run_id.is_none());
    assert!(result.written_files.is_empty());
    assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"hit");
    assert_eq!(
        fs::read(f.owner.path().join("BatchBackups")).unwrap(),
        b"not a directory"
    );
}

#[test]
fn execution_never_adds_later_matches_or_rescans_new_files() {
    let f = Fixture::new();
    f.write("matched.txt", b"hit hit");
    f.write("other.txt", b"miss");
    let info = f.start("done");
    f.complete(&info);
    f.write("other.txt", b"hit");
    f.write("new.txt", b"hit");
    let result = f.execute(&info, |_| {});
    assert_eq!(
        (
            result.planned_files,
            result.written_matches,
            result.written_files.len()
        ),
        (1, 2, 1)
    );
    assert_eq!(fs::read(f.path("matched.txt")).unwrap(), b"done done");
    assert_eq!(fs::read(f.path("other.txt")).unwrap(), b"hit");
    assert_eq!(fs::read(f.path("new.txt")).unwrap(), b"hit");
}

#[test]
fn changed_source_before_execution_fails_without_creating_a_backup_or_writing() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    let info = f.start("done");
    f.complete(&info);
    f.write("one.txt", b"new");
    let result = f.execute(&info, |_| {});
    assert_eq!(result.error.unwrap().code, "workspaceReplaceChanged");
    assert!(result.run_id.is_none() && result.written_files.is_empty());
    assert!(!f.owner.path().join("BatchBackups").exists());
    assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"new");
}

#[test]
fn source_changed_after_all_backups_stops_before_first_write() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    f.write("two.txt", b"hit");
    let info = f.start("done");
    f.complete(&info);
    let result = f.execute(&info, |stage| {
        if stage == ExecutionStage::AfterBackup {
            f.write("two.txt", b"new");
        }
    });
    assert!(result.written_files.is_empty());
    assert_eq!(
        result.error.as_ref().unwrap().code,
        "workspaceReplaceChanged"
    );
    assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"hit");
    assert_eq!(fs::read(f.path("two.txt")).unwrap(), b"new");
    let record = f
        .backup()
        .load_record(result.run_id.as_deref().unwrap())
        .unwrap();
    assert!(record.finished && record.modified_count == 0 && record.files.len() == 2);
}

#[test]
fn cancelling_after_backup_writes_nothing_and_finishes_the_record() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    let info = f.start("done");
    f.complete(&info);
    let result = f.execute(&info, |stage| {
        if stage == ExecutionStage::AfterBackup {
            f.state.cancel_replace_preview(f.session(&info)).unwrap();
        }
    });
    assert!(result.cancelled && result.written_files.is_empty());
    assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"hit");
    let record = f
        .backup()
        .load_record(result.run_id.as_deref().unwrap())
        .unwrap();
    assert!(record.finished && record.cancelled && record.modified_count == 0);
}

#[test]
fn cancelling_after_first_write_keeps_real_partial_results_and_all_backups() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    f.write("two.txt", b"hit");
    let info = f.start("done");
    f.complete(&info);
    let result = f.execute(&info, |stage| {
        if stage == ExecutionStage::AfterFile(0) {
            f.state.cancel_replace_preview(f.session(&info)).unwrap();
        }
    });
    assert!(result.cancelled && result.history_saved);
    assert_eq!((result.written_files.len(), result.written_matches), (1, 1));
    let written = &result.written_files[0].relative_path;
    assert_eq!(fs::read(f.path(written)).unwrap(), b"done");
    for name in ["one.txt", "two.txt"] {
        if name != written {
            assert_eq!(fs::read(f.path(name)).unwrap(), b"hit");
        }
    }
    let record = f
        .backup()
        .load_record(result.run_id.as_deref().unwrap())
        .unwrap();
    assert!(record.finished && record.cancelled);
    assert_eq!((record.modified_count, record.files.len()), (1, 2));
}

#[test]
fn closing_workspace_after_first_write_does_not_discard_partial_results() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    f.write("two.txt", b"hit");
    let info = f.start("done");
    f.complete(&info);
    let result = f.execute(&info, |stage| {
        if stage == ExecutionStage::AfterFile(0) {
            f.state.close(&f.root.id).unwrap();
        }
    });
    assert!(result.cancelled && result.history_saved);
    assert_eq!(result.written_files.len(), 1);
    assert!(
        f.backup()
            .load_record(result.run_id.as_deref().unwrap())
            .unwrap()
            .finished
    );
}

#[test]
fn backup_storage_inside_selected_workspace_is_rejected_before_writes() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    let info = f.start("done");
    f.complete(&info);
    let backup = ReplaceBackupStore::new(f.path("backups"));
    let result = f
        .state
        .execute_replace(f.session(&info), &backup, &f.files, &f.disk, |_| {})
        .unwrap();
    assert!(result.error.is_some() && result.written_files.is_empty());
    assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"hit");
}

#[test]
fn same_text_still_writes_utf8_without_bom_and_records_modification() {
    let f = Fixture::new();
    f.write("one.txt", b"\xef\xbb\xbfhit");
    let info = f.start("hit");
    f.complete(&info);
    let result = f.execute(&info, |_| {});
    assert_eq!((result.written_files.len(), result.written_matches), (1, 1));
    assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"hit");
    assert_eq!(
        f.backup()
            .load_record(result.run_id.as_deref().unwrap())
            .unwrap()
            .modified_count,
        1
    );
}

#[test]
fn zero_match_execution_creates_no_backup_and_cannot_reuse_preview() {
    let f = Fixture::new();
    f.write("one.txt", b"miss");
    let info = f.start("done");
    f.complete(&info);
    f.write("new.txt", b"hit");
    let result = f.execute(&info, |_| {});
    assert!(result.error.is_none() && result.run_id.is_none() && result.written_files.is_empty());
    assert!(!f.owner.path().join("BatchBackups").exists());
    assert_eq!(fs::read(f.path("new.txt")).unwrap(), b"hit");
    assert_eq!(
        f.state
            .execute_replace(f.session(&info), &f.backup(), &f.files, &f.disk, |_| {})
            .unwrap_err()
            .code,
        "workspaceReplaceUnavailable"
    );
}

#[test]
fn output_larger_than_search_limit_is_written_and_checked_successfully() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    let replacement = "x".repeat(1_100_000);
    let info = f.start(&replacement);
    f.complete(&info);
    let result = f.execute(&info, |_| {});
    assert!(result.error.is_none() && result.history_saved);
    assert_eq!(result.written_files.len(), 1);
    assert_eq!(fs::read(f.path("one.txt")).unwrap(), replacement.as_bytes());
}

#[test]
fn duplicate_execution_and_validation_are_rejected_while_running() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    let info = f.start("done");
    f.complete(&info);
    let result = f.execute(&info, |stage| {
        if stage == ExecutionStage::AfterBackup {
            assert_eq!(
                f.state
                    .execute_replace(f.session(&info), &f.backup(), &f.files, &f.disk, |_| {})
                    .unwrap_err()
                    .code,
                "workspaceSearchBusy"
            );
            assert_eq!(
                f.state
                    .validate_replace_preview(f.session(&info))
                    .unwrap_err()
                    .code,
                "workspaceSearchBusy"
            );
        }
    });
    assert!(result.error.is_none());
    assert_eq!(
        f.state
            .validate_replace_preview(f.session(&info))
            .unwrap_err()
            .code,
        "workspaceReplaceUnavailable"
    );
}

#[test]
fn registered_document_id_and_baseline_stay_until_a_real_reload_is_accepted() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    let doc = opened::register_bytes(&f.files, f.path("one.txt"), b"hit").unwrap();
    let info = f.start("done");
    f.complete(&info);
    let result = f.execute(&info, |_| {});
    assert_eq!(
        result.written_files[0].document_ids.as_slice(),
        std::slice::from_ref(&doc.id)
    );
    let records = f.files.0.lock().unwrap();
    let record = records.get(&doc.id).unwrap();
    assert_eq!(record.version, doc.version);
    assert_eq!(&*record.saved_text, "hit");
    assert!(!record.path_uncertain);
    assert_eq!(records.len(), 1);
    assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"done");
    let value = serde_json::to_value(result).unwrap();
    assert!(!value.to_string().contains("sha256"));
    assert!(!value.to_string().contains("root_native"));
}

#[test]
fn ordinary_saves_cannot_overlap_commit_or_overwrite_its_new_result() {
    use crate::files::{
        commands::{save_to_path, SaveRequest},
        snapshots::{FileSnapshots, SnapshotStore},
    };
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    let doc = opened::register_bytes(&f.files, f.path("one.txt"), b"hit").unwrap();
    let info = f.start("done");
    f.complete(&info);
    let mut saw_locked_commit = false;
    let result = f.execute(&info, |stage| {
        if stage == ExecutionStage::BeforeCommit(0) {
            assert!(matches!(
                f.files.0.try_lock(),
                Err(std::sync::TryLockError::WouldBlock)
            ));
            saw_locked_commit = true;
        }
    });
    assert!(saw_locked_commit && result.error.is_none());
    let snapshots = FileSnapshots(std::sync::Mutex::new(SnapshotStore::load(
        f.owner.path().join("Snapshots"),
        f.owner.path().join("preferences.json"),
    )));
    let request: SaveRequest = serde_json::from_value(serde_json::json!({
        "id": doc.id, "text": "hit newer edit", "name": "one.txt", "encoding": "utf-8",
        "version": doc.version, "saveAs": false,
    }))
    .unwrap();
    let error = save_to_path(
        &f.files,
        &snapshots,
        request,
        Some(f.path("one.txt")),
        false,
    )
    .err()
    .unwrap();
    assert_eq!(error.code, "externalChange");
    assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"done");
}

#[test]
fn changed_source_in_write_intent_hook_stops_before_the_atomic_commit() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    let info = f.start("done");
    f.complete(&info);
    let result = f.execute(&info, |stage| {
        if stage == ExecutionStage::BeforeCommit(0) {
            f.write("one.txt", b"new");
        }
    });
    assert!(result.written_files.is_empty() && result.failed_files.len() == 1);
    assert!(!result.failed_files[0].uncertain);
    assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"new");
    assert!(
        f.backup()
            .load_record(result.run_id.as_deref().unwrap())
            .unwrap()
            .finished
    );
}

#[cfg(unix)]
#[test]
fn uncertain_parent_blocks_queued_save_before_failure_history_is_saved() {
    use crate::files::{
        commands::{save_to_path, SaveRequest},
        snapshots::{FileSnapshots, SnapshotStore},
    };
    let f = Fixture::new();
    f.write("folder/one.txt", b"hit");
    f.write("later.txt", b"hit");
    let doc = opened::register_bytes(&f.files, f.path("folder/one.txt"), b"hit").unwrap();
    let snapshots = FileSnapshots(std::sync::Mutex::new(SnapshotStore::load(
        f.owner.path().join("Snapshots"),
        f.owner.path().join("preferences.json"),
    )));
    let info = f.start("done");
    f.complete(&info);
    let moved = f.path("moved");
    let mut checked_queued_save = false;
    let result = f.execute(&info, |stage| match stage {
        ExecutionStage::BeforeRename(0) => {
            fs::rename(f.path("folder"), &moved).unwrap();
            fs::create_dir(f.path("folder")).unwrap();
            // An old-content hash check alone would permit this substituted
            // path. Keep the bytes identical to the document's saved version.
            fs::write(f.path("folder/one.txt"), b"hit").unwrap();
        }
        ExecutionStage::AfterWriteAttempt(0) => {
            let record = f.files.0.lock().unwrap().get(&doc.id).unwrap().clone();
            assert!(record.path_uncertain);
            assert_eq!(record.version, doc.version);
            let request: SaveRequest = serde_json::from_value(serde_json::json!({
                "id": doc.id, "text": "queued edit", "name": "one.txt",
                "encoding": "utf-8", "version": doc.version, "saveAs": false,
            }))
            .unwrap();
            let error = save_to_path(
                &f.files,
                &snapshots,
                request,
                Some(f.path("folder/one.txt")),
                false,
            )
            .err()
            .unwrap();
            assert_eq!(error.code, "workspaceReplaceUncertain");
            assert_eq!(fs::read(f.path("folder/one.txt")).unwrap(), b"hit");
            checked_queued_save = true;
        }
        _ => {}
    });
    assert!(checked_queued_save);
    assert!(result.history_saved);
    assert!(result.written_files.is_empty());
    assert_eq!(result.failed_files.len(), 1);
    assert!(result.failed_files[0].uncertain);
    assert_eq!(fs::read(moved.join("one.txt")).unwrap(), b"done");
    assert_eq!(fs::read(f.path("folder/one.txt")).unwrap(), b"hit");
    assert_eq!(fs::read(f.path("later.txt")).unwrap(), b"hit");
    let record = f
        .backup()
        .load_record(result.run_id.as_ref().unwrap())
        .unwrap();
    assert_eq!(
        record.files[0].state,
        super::replace_backup_models::BackupFileState::Uncertain
    );
    assert!(record.finished);
}

#[test]
fn successful_write_invalidates_registered_node_id_and_refreshes_its_parent() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    let listed = f
        .state
        .list_directory(&f.root.id, &f.root.root_id, 200, None)
        .unwrap();
    let node_id = listed.entries[0].id.clone();
    let old_node = f.state.lock().unwrap().workspace.as_ref().unwrap().nodes[&node_id].clone();
    let info = f.start("done");
    f.complete(&info);
    let result = f.execute(&info, |_| {});
    assert!(result.error.is_none());
    assert_eq!(
        result.refresh_directory_ids.as_slice(),
        std::slice::from_ref(&f.root.root_id)
    );
    {
        let session = f.state.lock().unwrap();
        let workspace = session.workspace.as_ref().unwrap();
        assert!(!workspace.node_ids.contains_key(&old_node.relative));
        assert!(!workspace.nodes.contains_key(&node_id));
    }
    let refreshed = f
        .state
        .list_directory(&f.root.id, &f.root.root_id, 200, None)
        .unwrap();
    let new_id = &refreshed.entries[0].id;
    assert_ne!(new_id, &node_id);
    let session = f.state.lock().unwrap();
    assert_ne!(
        session.workspace.as_ref().unwrap().nodes[new_id]
            .chain
            .last(),
        old_node.chain.last()
    );
}

#[test]
fn native_folder_search_results_are_invalidated_after_a_real_write() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    let mut request = SearchRequest::fixture("hit");
    request.workspace_id = f.root.id.clone();
    request.directory_id = f.root.root_id.clone();
    let search = f.state.start_search(request).unwrap();
    let info = f.start("done");
    f.complete(&info);
    let result = f.execute(&info, |_| {});
    assert!(result.error.is_none());
    assert!(f
        .state
        .search_page(
            super::search_models::SearchSessionRequest {
                workspace_id: f.root.id.clone(),
                search_id: search.search_id,
            },
            std::sync::Arc::new(|_| {})
        )
        .is_err());
    assert!(f
        .state
        .lock()
        .unwrap()
        .workspace
        .as_ref()
        .unwrap()
        .search
        .is_none());
}

#[test]
fn replacing_preview_during_execution_keeps_old_partial_history_and_new_session() {
    let f = Fixture::new();
    f.write("one.txt", b"hit");
    f.write("two.txt", b"hit");
    let old = f.start("old");
    f.complete(&old);
    let mut next = None;
    let result = f.execute(&old, |stage| {
        if stage == ExecutionStage::AfterFile(0) {
            next = Some(f.start("new"));
        }
    });
    assert!(result.cancelled && result.history_saved);
    assert_eq!(result.written_files.len(), 1);
    let next = next.unwrap();
    f.complete(&next);
    let checked = f.state.validate_replace_preview(f.session(&next)).unwrap();
    assert_eq!((checked.file_count, checked.total_matches), (1, 1));
    assert_eq!(checked.preview_id, next.preview_id);
    assert_ne!(next.preview_id, old.preview_id);
    assert_eq!(
        f.backup()
            .load_record(result.run_id.as_deref().unwrap())
            .unwrap()
            .modified_count,
        1
    );
}

#[test]
fn incomplete_or_cancelled_preview_cannot_grant_execution() {
    let f = Fixture::new();
    for index in 0..101 {
        f.write(&format!("file{index}.txt"), b"hit");
    }
    let info = f.start("done");
    let first = f.state.replace_preview_page(f.session(&info)).unwrap();
    assert!(!first.finished);
    assert_eq!(
        f.state
            .execute_replace(f.session(&info), &f.backup(), &f.files, &f.disk, |_| {})
            .unwrap_err()
            .code,
        "workspaceReplaceUnavailable"
    );
    f.complete(&info);
    f.state.cancel_replace_preview(f.session(&info)).unwrap();
    assert_eq!(
        f.state
            .execute_replace(f.session(&info), &f.backup(), &f.files, &f.disk, |_| {})
            .unwrap_err()
            .code,
        "workspaceReplaceUnavailable"
    );
    assert!(!f.owner.path().join("BatchBackups").exists());
}

#[cfg(unix)]
#[test]
fn changed_parent_after_backups_cannot_write_the_new_or_moved_tree() {
    let f = Fixture::new();
    f.write("sub/one.txt", b"hit");
    let info = f.start("done");
    f.complete(&info);
    let result = f.execute(&info, |stage| {
        if stage == ExecutionStage::AfterBackup {
            fs::rename(f.path("sub"), f.owner.path().join("old-sub")).unwrap();
            f.write("sub/one.txt", b"hit");
        }
    });
    assert!(result.error.is_some() && result.written_files.is_empty());
    assert_eq!(fs::read(f.path("sub/one.txt")).unwrap(), b"hit");
    assert_eq!(
        fs::read(f.owner.path().join("old-sub/one.txt")).unwrap(),
        b"hit"
    );
}
