// Source: fixed main de52d696 WorkspaceReplaceRegressionTests / BatchBackupStore.
// These real-file fixtures additionally cover native names and durable intents.
use super::{
    paths::{self, Identity, Node},
    replace_backup_models::BackupFileState,
    replace_backup_store::{BackupStage, ReplaceBackupStore},
    replace_models::{ReplacePreviewFile, ReplacePreviewInfo},
    replace_native_path::{NativePath, StoredNode},
    replace_plan::{ReplacePlan, ReplacePlannedFile},
    search_models::SearchScopeInfo,
    search_read::read_search_file,
    search_scope::SearchScope,
};
use crate::files::FileError;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};

fn temporary() -> tempfile::TempDir {
    // macOS exposes /var as a symlink; production storage refuses linked parents.
    tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap()
}

fn plan(root_path: &Path, names: &[PathBuf]) -> ReplacePlan {
    let (root_path, root, root_identity) = paths::selected_root(root_path).unwrap();
    let scope = SearchScope {
        workspace_id: "backup-workspace".into(),
        directory_id: "backup-root".into(),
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
    let files = names
        .iter()
        .map(|relative| {
            let node = paths::file_node(&scope.root, relative).unwrap();
            let read = read_search_file(&scope, &node, &AtomicBool::new(false)).unwrap();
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
        files,
    }
}

fn write(root: &Path, name: &Path, bytes: &[u8]) {
    let path = root.join(name);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

fn run_id(store: &Path) -> String {
    fs::read_dir(store)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .file_name()
        .into_string()
        .unwrap()
}

fn intended_node(plan: &ReplacePlan, index: usize) -> Node {
    let name = format!("temporary-{index}");
    fs::write(plan.scope.root_path.join(&name), "new").unwrap();
    let identity = Identity::of(&plan.scope.root.symlink_metadata(&name).unwrap());
    let mut node = plan.files[index].node.clone();
    node.chain.last_mut().unwrap().1 = identity;
    node
}

#[test]
fn backup_preserves_bom_utf16_original_bytes_and_same_basename_in_distinct_directories() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [
        PathBuf::from("first/file.txt"),
        PathBuf::from("second/file.txt"),
        PathBuf::from("third/file.txt"),
    ];
    let values: [&[u8]; 3] = [
        b"\xef\xbb\xbfabc",
        b"\xff\xfea\0b\0c\0",
        b"\xfe\xff\0a\0b\0c",
    ];
    for (name, bytes) in names.iter().zip(values) {
        write(&root, name, bytes);
    }
    let plan = plan(&root, &names);
    let store = ReplaceBackupStore::new(folder.path().join("backups"));
    let run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    assert!(run.record.prepared);
    assert!(!run.record.finished);
    assert_eq!(run.record.schema_version, 3);
    assert_eq!(run.record.operation_kind, "workspaceReplace");
    assert_eq!(run.record.files.len(), 3);
    for (index, expected) in values.iter().enumerate() {
        assert_eq!(run.file_bytes(index).unwrap(), *expected);
        assert_eq!(fs::read(root.join(&names[index])).unwrap(), *expected);
        assert_eq!(run.record.files[index].state, BackupFileState::BackedUp);
        assert_eq!(
            run.record.files[index].raw_sha256,
            plan.files[index].raw_sha256
        );
        assert_eq!(
            run.record.files[index].backup_sha256,
            plan.files[index].raw_sha256
        );
        assert_ne!(run.record.files[index].id, plan.files[index].summary.id);
    }
    let restarted = ReplaceBackupStore::new(folder.path().join("backups"));
    let record = restarted.load_record(&run.record.id).unwrap();
    assert_eq!(record.files.len(), 3);
    assert_eq!(
        record.root_native_path.to_path().unwrap(),
        plan.scope.root_path
    );
    assert_eq!(
        record.files[1].original_node.to_node().unwrap(),
        plan.files[1].node
    );
    assert_eq!(record.query, "a");
    assert_eq!(record.replacement_size_bytes, 3);
    assert_eq!(record.replacement_sha256, run.record.replacement_sha256);
    let template = record.replacement_node.unwrap().to_node().unwrap();
    assert_eq!(
        template.relative,
        PathBuf::from(&record.id).join("replacement.txt")
    );
    assert_ne!(
        template.chain.last().unwrap().1,
        record.files[0]
            .backup_node
            .as_ref()
            .unwrap()
            .to_node()
            .unwrap()
            .chain
            .last()
            .unwrap()
            .1
    );
    assert_eq!(
        fs::read(run.directory.join("replacement.txt")).unwrap(),
        b"new"
    );
    run.verify_replacement(&AtomicBool::new(false)).unwrap();
}

#[cfg(target_os = "linux")]
#[test]
fn backup_persistence_roundtrips_non_utf8_root_and_two_lossy_equal_names() {
    use std::{ffi::OsString, os::unix::ffi::OsStringExt};
    let folder = temporary();
    let root = folder
        .path()
        .join(OsString::from_vec(b"workspace\xff".to_vec()));
    let names = [
        PathBuf::from(OsString::from_vec(b"a\xfe.txt".to_vec())),
        PathBuf::from(OsString::from_vec(b"a\xff.txt".to_vec())),
    ];
    assert_eq!(names[0].to_string_lossy(), names[1].to_string_lossy());
    write(&root, &names[0], b"abc");
    write(&root, &names[1], b"abcd");
    let plan = plan(&root, &names);
    let store = ReplaceBackupStore::new(folder.path().join("backups"));
    let run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    let record = store.load_record(&run.record.id).unwrap();
    assert_eq!(
        record.root_native_path.to_path().unwrap(),
        plan.scope.root_path
    );
    for (index, name) in names.iter().enumerate() {
        assert_eq!(record.files[index].relative_path.to_path().unwrap(), *name);
        assert_eq!(
            record.files[index].original_node.to_node().unwrap(),
            plan.files[index].node
        );
    }
    assert_ne!(record.files[0].id, record.files[1].id);
    assert_eq!(run.file_bytes(0).unwrap(), b"abc");
    assert_eq!(run.file_bytes(1).unwrap(), b"abcd");
}

#[test]
fn second_source_change_stops_preparation_without_writing_any_source() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [PathBuf::from("first.txt"), PathBuf::from("second.txt")];
    for name in &names {
        write(&root, name, b"abc");
    }
    let plan = plan(&root, &names);
    let storage = folder.path().join("backups");
    let store = ReplaceBackupStore::new(storage.clone());
    let error = store
        .prepare_with_hook(&plan, &AtomicBool::new(false), |stage, _| {
            if stage == BackupStage::BeforeFile(1) {
                fs::write(root.join(&names[1]), "external edit").unwrap();
            }
        })
        .err()
        .unwrap();
    assert_eq!(error.code, "workspaceReplaceChanged");
    assert_eq!(fs::read(root.join(&names[0])).unwrap(), b"abc");
    assert_eq!(fs::read(root.join(&names[1])).unwrap(), b"external edit");
    let record = store.load_record(&run_id(&storage)).unwrap();
    assert!(!record.prepared);
    assert!(record.finished);
    assert_eq!(record.modified_count, 0);
    assert_eq!(record.files[0].state, BackupFileState::BackedUp);
    assert_eq!(record.files[1].state, BackupFileState::Failed);
    assert_eq!(record.error.unwrap().code, "workspaceReplaceChanged");
}

#[test]
fn earlier_source_edit_during_later_backup_is_detected_before_prepared() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [PathBuf::from("first.txt"), PathBuf::from("second.txt")];
    for name in &names {
        write(&root, name, b"abc");
    }
    let plan = plan(&root, &names);
    let storage = folder.path().join("backups");
    let store = ReplaceBackupStore::new(storage.clone());
    let error = store
        .prepare_with_hook(&plan, &AtomicBool::new(false), |stage, _| {
            if stage == BackupStage::AfterFile(1) {
                fs::write(root.join(&names[0]), "external").unwrap();
            }
        })
        .err()
        .unwrap();
    assert_eq!(error.code, "workspaceReplaceChanged");
    let record = store.load_record(&run_id(&storage)).unwrap();
    assert!(!record.prepared);
    assert_eq!(record.modified_count, 0);
    assert_eq!(record.files.len(), 2);
    assert_eq!(fs::read(root.join(&names[1])).unwrap(), b"abc");
}

#[test]
fn cancellation_before_and_during_backup_never_returns_a_write_permit() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [PathBuf::from("first.txt"), PathBuf::from("second.txt")];
    for name in &names {
        write(&root, name, b"abc");
    }
    let plan = plan(&root, &names);
    let initial = folder.path().join("initial");
    let store = ReplaceBackupStore::new(initial.clone());
    assert_eq!(
        store
            .prepare(&plan, &AtomicBool::new(true))
            .err()
            .unwrap()
            .code,
        "workspaceSearchCancelled"
    );
    assert!(!initial.exists());
    for (suffix, at) in [
        ("one", BackupStage::AfterFile(0)),
        ("all", BackupStage::BeforePreparedManifest),
    ] {
        let storage = folder.path().join(suffix);
        let store = ReplaceBackupStore::new(storage.clone());
        let cancel = AtomicBool::new(false);
        assert_eq!(
            store
                .prepare_with_hook(&plan, &cancel, |stage, _| {
                    if stage == at {
                        cancel.store(true, Ordering::Release);
                    }
                })
                .err()
                .unwrap()
                .code,
            "workspaceSearchCancelled"
        );
        let record = store.load_record(&run_id(&storage)).unwrap();
        assert!(record.cancelled);
        assert!(record.finished);
        assert!(!record.prepared);
        assert_eq!(record.modified_count, 0);
    }
    for name in &names {
        assert_eq!(fs::read(root.join(name)).unwrap(), b"abc");
    }
}

#[test]
fn backup_storage_inside_workspace_or_under_an_ordinary_file_is_rejected() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [PathBuf::from("file.txt")];
    write(&root, &names[0], b"abc");
    let plan = plan(&root, &names);
    let inside = root.join("new-backup-dir");
    assert!(ReplaceBackupStore::new(inside.clone())
        .prepare(&plan, &AtomicBool::new(false))
        .is_err());
    assert!(!inside.exists());
    let ordinary = folder.path().join("ordinary");
    fs::write(&ordinary, "original").unwrap();
    assert!(ReplaceBackupStore::new(ordinary.join("backups"))
        .prepare(&plan, &AtomicBool::new(false))
        .is_err());
    assert_eq!(fs::read(&ordinary).unwrap(), b"original");
    assert_eq!(fs::read(root.join(&names[0])).unwrap(), b"abc");
}

#[cfg(unix)]
#[test]
fn backup_storage_symlink_parent_and_unwritable_destination_are_rejected() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [PathBuf::from("file.txt")];
    write(&root, &names[0], b"abc");
    let plan = plan(&root, &names);
    let actual = folder.path().join("actual");
    fs::create_dir(&actual).unwrap();
    let link = folder.path().join("link");
    symlink(&actual, &link).unwrap();
    assert!(ReplaceBackupStore::new(link.join("backup"))
        .prepare(&plan, &AtomicBool::new(false))
        .is_err());
    assert!(!actual.join("backup").exists());
    // Root can bypass Unix permission bits; keep the permission test meaningful.
    if unsafe { libc::geteuid() } != 0 {
        fs::set_permissions(&actual, fs::Permissions::from_mode(0o500)).unwrap();
        let result =
            ReplaceBackupStore::new(actual.clone()).prepare(&plan, &AtomicBool::new(false));
        fs::set_permissions(&actual, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(result.is_err());
    }
    assert_eq!(fs::read(root.join(&names[0])).unwrap(), b"abc");
}

#[test]
fn corrupt_backup_bytes_and_manifest_change_are_not_accepted() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [PathBuf::from("file.txt")];
    write(&root, &names[0], b"abc");
    let plan = plan(&root, &names);
    let store = ReplaceBackupStore::new(folder.path().join("backups"));
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    let backup = run
        .directory
        .join("files")
        .join(format!("{}.bin", run.record.files[0].id));
    fs::write(backup, "def").unwrap();
    assert_eq!(
        run.file_bytes(0).unwrap_err().code,
        "workspaceReplaceBackupCorrupt"
    );
    fs::write(run.directory.join("manifest.json"), "{}").unwrap();
    assert!(run
        .mark_write_intent(0, &intended_node(&plan, 0), &"a".repeat(64))
        .is_err());
    assert_eq!(run.record.files[0].state, BackupFileState::BackedUp);
    assert_eq!(fs::read(root.join(&names[0])).unwrap(), b"abc");
}

#[test]
fn final_manifest_failure_does_not_return_prepared_or_modify_sources() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [PathBuf::from("file.txt")];
    write(&root, &names[0], b"abc");
    let plan = plan(&root, &names);
    let store = ReplaceBackupStore::new(folder.path().join("backups"));
    let error = store
        .prepare_with_hook(&plan, &AtomicBool::new(false), |stage, directory| {
            if stage == BackupStage::BeforePreparedManifest {
                fs::rename(
                    directory.join("manifest.json"),
                    directory.join("saved-manifest.json"),
                )
                .unwrap();
                fs::create_dir(directory.join("manifest.json")).unwrap();
            }
        })
        .err()
        .unwrap();
    assert_eq!(error.code, "workspaceReplaceBackup");
    assert!(error.detail.contains("diagnostic manifest"));
    assert_eq!(fs::read(root.join(&names[0])).unwrap(), b"abc");
}

#[test]
fn write_intent_and_partial_cancelled_results_are_persisted_across_restart() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [
        PathBuf::from("one.txt"),
        PathBuf::from("two.txt"),
        PathBuf::from("three.txt"),
    ];
    for name in &names {
        write(&root, name, b"abc");
    }
    let plan = plan(&root, &names);
    let storage = folder.path().join("backups");
    let store = ReplaceBackupStore::new(storage.clone());
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    let first = intended_node(&plan, 0);
    let second = intended_node(&plan, 1);
    let first_sha = "a".repeat(64);
    let second_sha = "b".repeat(64);
    run.mark_write_intent(0, &first, &first_sha).unwrap();
    let intent = store.load_record(&run.record.id).unwrap();
    assert_eq!(intent.files[0].state, BackupFileState::Writing);
    assert_eq!(
        intent.files[0]
            .intended_node
            .as_ref()
            .unwrap()
            .to_node()
            .unwrap(),
        first
    );
    assert_eq!(
        intent.files[0].new_sha256.as_deref(),
        Some(first_sha.as_str())
    );
    run.mark_written(0, &first, &first_sha).unwrap();
    run.mark_write_intent(1, &second, &second_sha).unwrap();
    let error = FileError::new("workspaceReplaceChanged", "target changed after commit");
    run.mark_failed(1, &error, true).unwrap();
    run.finish(true, Some(&error)).unwrap();
    let record = ReplaceBackupStore::new(storage)
        .load_record(&run.record.id)
        .unwrap();
    assert!(record.prepared && record.finished && record.cancelled);
    assert_eq!(record.modified_count, 1);
    assert_eq!(record.files[0].state, BackupFileState::Written);
    assert_eq!(record.files[1].state, BackupFileState::Uncertain);
    assert_eq!(record.files[2].state, BackupFileState::BackedUp);
    assert_eq!(record.error.unwrap().code, "workspaceReplaceChanged");
    assert!(run
        .mark_write_intent(2, &intended_node(&plan, 2), &first_sha)
        .is_err());
    assert_eq!(run.file_bytes(0).unwrap(), b"abc");
}

#[test]
fn writing_must_match_persisted_identity_and_invalid_indices_are_rejected() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [PathBuf::from("file.txt")];
    write(&root, &names[0], b"abc");
    let plan = plan(&root, &names);
    let store = ReplaceBackupStore::new(folder.path().join("backups"));
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    let node = intended_node(&plan, 0);
    assert!(run.mark_written(0, &node, &"a".repeat(64)).is_err());
    assert!(run.mark_write_intent(0, &node, "not-a-digest").is_err());
    assert!(run.file_bytes(1).is_err());
    assert!(run.mark_write_intent(1, &node, &"a".repeat(64)).is_err());
    run.mark_write_intent(0, &node, &"a".repeat(64)).unwrap();
    assert!(run
        .mark_written(0, &plan.files[0].node, &"a".repeat(64))
        .is_err());
    assert!(run.mark_written(0, &node, &"b".repeat(64)).is_err());
    assert_eq!(run.record.files[0].state, BackupFileState::Writing);
}

#[test]
fn deserialized_native_paths_and_node_chains_must_be_valid() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [PathBuf::from("file.txt")];
    write(&root, &names[0], b"abc");
    let plan = plan(&root, &names);
    let original = StoredNode::from_node(&plan.files[0].node);
    for relative in [Path::new("../file.txt"), Path::new("/file.txt")] {
        let mut invalid = original.clone();
        invalid.relative = NativePath::from_path(relative);
        assert!(invalid.to_node().is_err());
    }
    let mut invalid = original.clone();
    invalid.chain.clear();
    assert!(invalid.to_node().is_err());
    let mut invalid = original.clone();
    invalid.chain[0].0 = NativePath::from_path(Path::new("different.txt"));
    assert!(invalid.to_node().is_err());
    #[cfg(unix)]
    {
        assert!(NativePath::Windows(vec![65]).to_path().is_err());
        assert!(NativePath::Unix(vec![65, 0]).to_path().is_err());
    }
    #[cfg(windows)]
    {
        assert!(NativePath::Unix(vec![65]).to_path().is_err());
        assert!(NativePath::Windows(vec![65, 0]).to_path().is_err());
    }
    let storage = folder.path().join("backups");
    let store = ReplaceBackupStore::new(storage);
    let run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    let mut record = store.load_record(&run.record.id).unwrap();
    record.files[0].relative_path = NativePath::from_path(Path::new("../file.txt"));
    fs::write(
        run.directory.join("manifest.json"),
        serde_json::to_vec(&record).unwrap(),
    )
    .unwrap();
    assert!(store.load_record(&run.record.id).is_err());
    assert!(store.load_record("../workspace").is_err());
}

#[cfg(unix)]
#[test]
fn backup_run_parent_replacement_is_rejected_even_when_open_handle_survives() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [PathBuf::from("file.txt")];
    write(&root, &names[0], b"abc");
    let plan = plan(&root, &names);
    let storage = folder.path().join("backups");
    let store = ReplaceBackupStore::new(storage.clone());
    let run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    fs::rename(&storage, folder.path().join("old-backups")).unwrap();
    fs::create_dir(&storage).unwrap();
    assert!(run.file_bytes(0).is_err());
    assert_eq!(fs::read(root.join(&names[0])).unwrap(), b"abc");
}

#[test]
fn full_64_mib_template_is_stored_once_and_state_manifests_remain_small() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [PathBuf::from("one.txt"), PathBuf::from("two.txt")];
    for name in &names {
        write(&root, name, b"a");
    }
    let mut plan = plan(&root, &names);
    plan.info.replacement = "x".repeat(crate::files::MAX_FILE_BYTES as usize);
    let store = ReplaceBackupStore::new(folder.path().join("backups"));
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    let template = run.record.replacement_node.clone().unwrap();
    let template_path = run.directory.join("replacement.txt");
    let before = fs::metadata(&template_path).unwrap();
    assert_eq!(before.len(), crate::files::MAX_FILE_BYTES);
    assert_eq!(
        run.record.replacement_size_bytes,
        crate::files::MAX_FILE_BYTES
    );
    assert!(
        fs::metadata(run.directory.join("manifest.json"))
            .unwrap()
            .len()
            < 16 * 1024
    );
    assert_eq!(
        fs::read_dir(run.directory.join("files")).unwrap().count(),
        2
    );
    for index in 0..2 {
        assert_eq!(run.file_bytes(index).unwrap(), b"a");
        let backup = run.record.files[index]
            .backup_node
            .as_ref()
            .unwrap()
            .to_node()
            .unwrap();
        assert_ne!(
            backup.chain.last().unwrap().1,
            template.to_node().unwrap().chain.last().unwrap().1
        );
        let node = intended_node(&plan, index);
        let sha256 = "a".repeat(64);
        run.mark_write_intent(index, &node, &sha256).unwrap();
        run.mark_written(index, &node, &sha256).unwrap();
        assert!(
            fs::metadata(run.directory.join("manifest.json"))
                .unwrap()
                .len()
                < 16 * 1024
        );
    }
    run.finish(false, None).unwrap();
    assert_eq!(run.record.replacement_node, Some(template.clone()));
    let after = fs::metadata(&template_path).unwrap();
    assert_eq!(after.len(), before.len());
    assert_eq!(after.modified().unwrap(), before.modified().unwrap());
    run.verify_replacement(&AtomicBool::new(false)).unwrap();
    let restarted = store.load_record(&run.record.id).unwrap();
    assert_eq!(restarted.replacement_node, Some(template));
    assert_eq!(restarted.modified_count, 2);
    let metadata = fs::read(run.directory.join("manifest.json")).unwrap();
    assert!(metadata.len() < 16 * 1024);
    let metadata: serde_json::Value = serde_json::from_slice(&metadata).unwrap();
    assert!(metadata.get("replacement").is_none());
    assert!(metadata.get("replacementNode").is_some());
    assert_eq!(
        fs::read_dir(&run.directory)
            .unwrap()
            .filter(|entry| entry.as_ref().unwrap().file_name() == "replacement.txt")
            .count(),
        1
    );
}

#[test]
fn template_reference_rejects_changed_bytes_and_same_bytes_in_a_new_file() {
    let folder = temporary();
    let root = folder.path().join("workspace");
    let names = [PathBuf::from("one.txt")];
    write(&root, &names[0], b"abc");
    let plan = plan(&root, &names);
    let store = ReplaceBackupStore::new(folder.path().join("backups"));
    let run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    let path = run.directory.join("replacement.txt");
    fs::write(&path, b"bad").unwrap();
    assert!(run.verify_replacement(&AtomicBool::new(false)).is_err());
    fs::write(&path, b"new").unwrap();
    run.verify_replacement(&AtomicBool::new(false)).unwrap();
    fs::rename(&path, run.directory.join("old-replacement.txt")).unwrap();
    fs::write(&path, b"new").unwrap();
    assert!(run.verify_replacement(&AtomicBool::new(false)).is_err());
    assert_eq!(run.file_bytes(0).unwrap(), b"abc");
}
