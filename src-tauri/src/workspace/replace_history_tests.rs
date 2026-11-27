// Source: main BatchRunHistoryStore retention and restore history. Fixtures are
// small real files; no large duplicate templates or application process required.
use super::{
    paths::{self, Identity, Node},
    replace_backup_models::{BackupFileState, RestoreFileState, RETENTION_MILLIS},
    replace_backup_store::{BackupStage, PreparedReplaceRun, ReplaceBackupStore},
    replace_history_prune::delete_run,
    replace_models::{ReplacePreviewFile, ReplacePreviewInfo},
    replace_native_path::StoredNode,
    replace_plan::{ReplacePlan, ReplacePlannedFile},
    search_models::SearchScopeInfo,
    search_read::read_search_file,
    search_scope::SearchScope,
};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};

fn temporary() -> tempfile::TempDir {
    tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap()
}
fn scope(path: &Path) -> SearchScope {
    let (root_path, root, root_identity) = paths::selected_root(path).unwrap();
    SearchScope {
        workspace_id: "history-workspace".into(),
        directory_id: "history-root".into(),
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
    }
}
fn plan(root: &Path) -> ReplacePlan {
    let scope = scope(root);
    let node = paths::file_node(&scope.root, Path::new("file.txt")).unwrap();
    let raw = read_search_file(&scope, &node, &AtomicBool::new(false)).unwrap();
    ReplacePlan {
        info: ReplacePreviewInfo {
            workspace_id: scope.workspace_id.clone(),
            preview_id: uuid::Uuid::new_v4().to_string(),
            scope: SearchScopeInfo {
                directory_id: scope.directory_id.clone(),
                name: scope.name.clone(),
                path: scope.path.clone(),
            },
            query: "a".into(),
            replacement: "new".into(),
            match_case: true,
            whole_word: false,
            is_regex: false,
        },
        scope,
        files: vec![ReplacePlannedFile {
            node,
            raw_sha256: raw.raw_sha256,
            summary: ReplacePreviewFile {
                id: uuid::Uuid::new_v4().to_string(),
                file_name: "file.txt".into(),
                path: root.join("file.txt").to_string_lossy().into_owned(),
                relative_path: "file.txt".into(),
                match_count: 1,
                changed: true,
            },
        }],
    }
}
fn setup() -> (tempfile::TempDir, ReplacePlan, ReplaceBackupStore) {
    let directory = temporary();
    let root = directory.path().join("workspace");
    fs::create_dir(&root).unwrap();
    fs::write(root.join("file.txt"), b"a").unwrap();
    let plan = plan(&root);
    let store = ReplaceBackupStore::new(directory.path().join("backups"));
    (directory, plan, store)
}
fn checksum(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn intent(plan: &ReplacePlan, bytes: &[u8], name: &str) -> Node {
    fs::write(plan.scope.root_path.join(name), bytes).unwrap();
    let mut node = plan.files[0].node.clone();
    node.chain.last_mut().unwrap().1 =
        Identity::of(&plan.scope.root.symlink_metadata(name).unwrap());
    node
}
fn commit(plan: &ReplacePlan, name: &str) {
    fs::rename(
        plan.scope.root_path.join(name),
        plan.scope.root_path.join("file.txt"),
    )
    .unwrap();
}
fn written_run(plan: &ReplacePlan, store: &ReplaceBackupStore) -> PreparedReplaceRun {
    let mut run = store.prepare(plan, &AtomicBool::new(false)).unwrap();
    let node = intent(plan, b"new", "replacement.tmp");
    run.mark_write_intent(0, &node, &checksum(b"new")).unwrap();
    commit(plan, "replacement.tmp");
    run.mark_written(0, &node, &checksum(b"new")).unwrap();
    run.finish(false, None).unwrap();
    run
}

#[test]
fn active_preparation_is_not_listed_reconciled_or_removed() {
    let (_dir, plan, store) = setup();
    let cancel = AtomicBool::new(false);
    let run = store
        .prepare_with_hook(&plan, &cancel, |stage, path| {
            if stage == BackupStage::BeforeFile(0) {
                let list = store.list_history(&plan.scope, &cancel, u64::MAX).unwrap();
                assert!(list.runs.is_empty());
                assert_eq!(list.pruned_runs, 0);
                assert!(path.join("manifest.json").exists());
            }
        })
        .unwrap();
    let id = run.record.id.clone();
    assert_eq!(
        store
            .load_run(&plan.scope, &id, &cancel)
            .err()
            .unwrap()
            .code,
        "workspaceReplaceBusy"
    );
    assert_eq!(
        store
            .clear_history(&plan.scope, &cancel)
            .unwrap()
            .pruned_runs,
        0
    );
    assert!(run.directory.exists());
    drop(run);
    let loaded = store.load_run(&plan.scope, &id, &cancel).unwrap();
    assert!(loaded.record.finished);
    assert!(loaded.record.cancelled);
}

#[test]
fn interrupted_writing_without_commit_becomes_failed_and_preserves_original() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    let node = intent(&plan, b"new", "replacement.tmp");
    run.mark_write_intent(0, &node, &checksum(b"new")).unwrap();
    let id = run.record.id.clone();
    let expiry = run.record.expires_at_millis;
    drop(run);
    let loaded = store
        .load_run(&plan.scope, &id, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(loaded.record.files[0].state, BackupFileState::Failed);
    assert_eq!(loaded.record.modified_count, 0);
    assert_eq!(loaded.record.expires_at_millis, expiry);
    assert_eq!(loaded.file_bytes(0).unwrap(), b"a");
    assert_eq!(
        fs::read(plan.scope.root_path.join("file.txt")).unwrap(),
        b"a"
    );
}

#[test]
fn interrupted_committed_intent_is_confirmed_written_after_restart() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    let node = intent(&plan, b"new", "replacement.tmp");
    run.mark_write_intent(0, &node, &checksum(b"new")).unwrap();
    commit(&plan, "replacement.tmp");
    let id = run.record.id.clone();
    drop(run);
    let loaded = store
        .load_run(&plan.scope, &id, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(loaded.record.files[0].state, BackupFileState::Written);
    assert_eq!(
        loaded.record.files[0].written_node,
        Some(StoredNode::from_node(&node))
    );
    assert_eq!(loaded.record.modified_count, 1);
    assert!(loaded.record.finished && loaded.record.cancelled);
}

#[test]
fn equal_output_bytes_at_external_inode_stay_uncertain_and_are_not_restorable() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    let node = intent(&plan, b"new", "replacement.tmp");
    run.mark_write_intent(0, &node, &checksum(b"new")).unwrap();
    intent(&plan, b"new", "external.tmp");
    commit(&plan, "external.tmp");
    let id = run.record.id.clone();
    drop(run);
    let loaded = store
        .load_run(&plan.scope, &id, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(loaded.record.files[0].state, BackupFileState::Uncertain);
    drop(loaded);
    let list = store
        .list_history(&plan.scope, &AtomicBool::new(false), 0)
        .unwrap();
    assert_eq!(list.runs[0].restorable_files, 0);
    assert_eq!(
        fs::read(plan.scope.root_path.join("file.txt")).unwrap(),
        b"new"
    );
}

#[test]
fn current_root_scope_can_load_original_subdirectory_history() {
    let (_dir, mut plan, store) = setup();
    fs::create_dir(plan.scope.root_path.join("nested")).unwrap();
    fs::rename(
        plan.scope.root_path.join("file.txt"),
        plan.scope.root_path.join("nested/file.txt"),
    )
    .unwrap();
    let root_scope = plan.scope.clone();
    plan.scope.node = paths::resolve_node(&plan.scope.root, Path::new("nested")).unwrap();
    plan.scope.relative_root = PathBuf::from("nested");
    plan.files[0].node = paths::file_node(&plan.scope.root, Path::new("nested/file.txt")).unwrap();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let id = run.record.id.clone();
    drop(run);
    let loaded = store
        .load_run(&root_scope, &id, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(
        loaded.record.scope_node.to_node().unwrap().relative,
        Path::new("nested")
    );
}

#[test]
fn old_schema_three_without_restore_fields_still_loads() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let id = run.record.id.clone();
    let manifest = run.directory.join("manifest.json");
    drop(run);
    let mut json: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
    for name in [
        "restoreState",
        "restoredAtMillis",
        "restoreIntendedNode",
        "restoreSha256",
        "restoredNode",
        "restoreError",
    ] {
        json["files"][0].as_object_mut().unwrap().remove(name);
    }
    fs::write(manifest, serde_json::to_vec(&json).unwrap()).unwrap();
    let run = store
        .load_run(&plan.scope, &id, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(run.record.files[0].restore_state, RestoreFileState::None);
}

#[test]
fn interrupted_restore_commit_is_confirmed_without_changing_execute_counts() {
    let (_dir, plan, store) = setup();
    let mut run = written_run(&plan, &store);
    let node = intent(&plan, b"a", "restore.tmp");
    run.mark_restore_intent(0, &node, &checksum(b"a")).unwrap();
    commit(&plan, "restore.tmp");
    let id = run.record.id.clone();
    drop(run);
    let loaded = store
        .load_run(&plan.scope, &id, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(loaded.record.modified_count, 1);
    assert!(!loaded.record.cancelled);
    assert_eq!(loaded.record.files[0].state, BackupFileState::Written);
    assert_eq!(
        loaded.record.files[0].restore_state,
        RestoreFileState::Restored
    );
    assert!(loaded.record.files[0].restored_at_millis.is_some());
}

#[test]
fn restore_before_commit_failure_is_retryable_and_output_digest_must_match_original() {
    let (_dir, plan, store) = setup();
    let mut run = written_run(&plan, &store);
    let failure = crate::files::FileError::new("readonly", "before commit");
    run.mark_restore_failed(0, &failure, false).unwrap();
    let node = intent(&plan, b"a", "restore.tmp");
    assert!(run
        .mark_restore_intent(0, &node, &checksum(b"wrong"))
        .is_err());
    run.mark_restore_intent(0, &node, &checksum(b"a")).unwrap();
    let id = run.record.id.clone();
    drop(run);
    let mut loaded = store
        .load_run(&plan.scope, &id, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(
        loaded.record.files[0].restore_state,
        RestoreFileState::Failed
    );
    loaded
        .mark_restore_intent(0, &node, &checksum(b"a"))
        .unwrap();
    commit(&plan, "restore.tmp");
    loaded.mark_restored(0, &node, &checksum(b"a")).unwrap();
    assert_eq!(loaded.record.modified_count, 1);
    assert!(loaded
        .mark_restore_intent(0, &node, &checksum(b"a"))
        .is_err());
}

#[test]
fn external_edit_during_interrupted_restore_remains_uncertain() {
    let (_dir, plan, store) = setup();
    let mut run = written_run(&plan, &store);
    let node = intent(&plan, b"a", "restore.tmp");
    run.mark_restore_intent(0, &node, &checksum(b"a")).unwrap();
    fs::write(plan.scope.root_path.join("file.txt"), b"user edit").unwrap();
    let id = run.record.id.clone();
    drop(run);
    let loaded = store
        .load_run(&plan.scope, &id, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(
        loaded.record.files[0].restore_state,
        RestoreFileState::Uncertain
    );
    assert_eq!(
        fs::read(plan.scope.root_path.join("file.txt")).unwrap(),
        b"user edit"
    );
}

#[test]
fn retention_removes_expired_and_keeps_ten_per_actual_root() {
    let (dir, plan, store) = setup();
    let cancel = AtomicBool::new(false);
    for _ in 0..12 {
        let mut run = store.prepare(&plan, &cancel).unwrap();
        run.finish(false, None).unwrap();
    }
    let root2 = dir.path().join("second-workspace");
    fs::create_dir(&root2).unwrap();
    fs::write(root2.join("file.txt"), b"a").unwrap();
    let other = plan_for_other_root(&root2);
    let mut run2 = store.prepare(&other, &cancel).unwrap();
    run2.finish(false, None).unwrap();
    let other_dir = run2.directory.clone();
    drop(run2);
    let list = store.list_history(&plan.scope, &cancel, 0).unwrap();
    assert_eq!(list.pruned_runs, 2);
    assert_eq!(list.runs.len(), 10);
    assert!(other_dir.exists());
    let newest_expiry = list
        .runs
        .iter()
        .filter_map(|run| run.expires_at_millis)
        .max()
        .unwrap();
    assert_eq!(
        store
            .prune_history(&plan.scope, &cancel, newest_expiry)
            .unwrap()
            .pruned_runs,
        10
    );
    assert!(other_dir.exists());
    assert_eq!(
        fs::read(plan.scope.root_path.join("file.txt")).unwrap(),
        b"a"
    );
}
fn plan_for_other_root(root: &Path) -> ReplacePlan {
    plan(root)
}

#[test]
fn clear_preserves_active_other_root_and_all_workspace_files() {
    let (dir, plan, store) = setup();
    let cancel = AtomicBool::new(false);
    let active = store.prepare(&plan, &cancel).unwrap();
    let mut finished = store.prepare(&plan, &cancel).unwrap();
    finished.finish(false, None).unwrap();
    let finished_dir = finished.directory.clone();
    drop(finished);
    let root2 = dir.path().join("second-workspace");
    fs::create_dir(&root2).unwrap();
    fs::write(root2.join("file.txt"), b"a").unwrap();
    let mut other = store
        .prepare(&plan_for_other_root(&root2), &cancel)
        .unwrap();
    other.finish(false, None).unwrap();
    let other_dir = other.directory.clone();
    drop(other);
    let result = store.clear_history(&plan.scope, &cancel).unwrap();
    assert_eq!(result.pruned_runs, 1);
    assert!(!finished_dir.exists());
    assert!(active.directory.exists() && other_dir.exists());
    assert_eq!(
        fs::read(plan.scope.root_path.join("file.txt")).unwrap(),
        b"a"
    );
}

#[test]
fn damaged_manifest_backup_or_extra_entry_is_reported_and_never_deleted() {
    for damage in 0..3 {
        let (_dir, plan, store) = setup();
        let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
        run.finish(false, None).unwrap();
        let path = run.directory.clone();
        let backup = run.record.files[0]
            .backup_node
            .as_ref()
            .unwrap()
            .to_node()
            .unwrap()
            .relative;
        drop(run);
        match damage {
            0 => fs::write(path.join("manifest.json"), b"{damaged").unwrap(),
            1 => fs::write(store.path.join(backup), b"bad").unwrap(),
            _ => fs::write(path.join("unregistered.txt"), b"user data").unwrap(),
        }
        let result = store
            .clear_history(&plan.scope, &AtomicBool::new(false))
            .unwrap();
        assert_eq!(result.pruned_runs, 0);
        assert!(!result.warnings.is_empty());
        assert!(path.join("manifest.json").exists());
        assert_eq!(
            fs::read(plan.scope.root_path.join("file.txt")).unwrap(),
            b"a"
        );
    }
}

#[test]
fn cancellation_before_clear_and_load_never_changes_files() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let id = run.record.id.clone();
    let directory = run.directory.clone();
    drop(run);
    let cancel = AtomicBool::new(true);
    assert_eq!(
        store
            .clear_history(&plan.scope, &cancel)
            .err()
            .unwrap()
            .code,
        "workspaceSearchCancelled"
    );
    assert_eq!(
        store
            .load_run(&plan.scope, &id, &cancel)
            .err()
            .unwrap()
            .code,
        "workspaceSearchCancelled"
    );
    assert!(directory.join("manifest.json").exists());
}

#[test]
fn cleanup_rechecks_backup_identity_after_preflight_before_first_delete() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let backup = store.path.join(
        run.record.files[0]
            .backup_node
            .as_ref()
            .unwrap()
            .to_node()
            .unwrap()
            .relative,
    );
    let run_directory = run.directory.clone();
    let result = delete_run(&mut run, &plan.scope, &AtomicBool::new(false), || {
        fs::write(run_directory.join("outside.tmp"), b"a").unwrap();
        fs::rename(run_directory.join("outside.tmp"), &backup).unwrap();
    });
    assert!(result.is_err());
    assert!(run.directory.join("manifest.json").exists());
    assert_eq!(fs::read(backup).unwrap(), b"a");
}

#[test]
fn cancelled_cleanup_after_preflight_removes_nothing() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let cancel = AtomicBool::new(false);
    let result = delete_run(&mut run, &plan.scope, &cancel, || {
        cancel.store(true, Ordering::Relaxed);
    });
    assert_eq!(result.err().unwrap().code, "workspaceSearchCancelled");
    assert_eq!(run.file_bytes(0).unwrap(), b"a");
    assert!(run.directory.join("manifest.json").exists());
}

#[test]
fn serialized_product_history_has_no_native_paths_hashes_or_storage_location() {
    let (_dir, plan, store) = setup();
    let run = written_run(&plan, &store);
    let expiry = run.record.expires_at_millis;
    assert!(expiry >= run.record.created_at_millis + RETENTION_MILLIS);
    drop(run);
    let list = store
        .list_history(&plan.scope, &AtomicBool::new(false), 0)
        .unwrap();
    assert_eq!(list.runs[0].restorable_files, 1);
    let json = serde_json::to_string(&list).unwrap();
    for secret in [
        "sha256",
        "rootNativePath",
        "originalNode",
        "backupNode",
        "replacementNode",
        "platform",
        "units",
        "backups",
    ] {
        assert!(!json.contains(secret), "{secret}");
    }
    assert!(!json.contains(&plan.scope.root_path.to_string_lossy().into_owned()));
    assert_eq!(list.runs[0].files[0].relative_path, "file.txt");
}

#[cfg(unix)]
#[test]
fn cleanup_refuses_backup_link_and_preserves_outside_target() {
    use std::os::unix::fs::symlink;
    let (dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let backup = store.path.join(
        run.record.files[0]
            .backup_node
            .as_ref()
            .unwrap()
            .to_node()
            .unwrap()
            .relative,
    );
    let run_dir = run.directory.clone();
    drop(run);
    let outside = dir.path().join("outside.txt");
    fs::write(&outside, b"a").unwrap();
    fs::remove_file(&backup).unwrap();
    symlink(&outside, &backup).unwrap();
    let result = store
        .clear_history(&plan.scope, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(result.pruned_runs, 0);
    assert!(!result.warnings.is_empty());
    assert_eq!(fs::read(outside).unwrap(), b"a");
    assert!(run_dir.join("manifest.json").exists());
}

#[path = "replace_history_cleanup_tests.rs"]
mod cleanup_tests;
