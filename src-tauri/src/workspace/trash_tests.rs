use super::{
    rename_tests::{history, node, save_request},
    tests::select,
    trash_models::{TrashPreparation, PREPARATION_LIFETIME},
    trash_platform::TrashReceipt,
    WorkspaceSessions,
};
use crate::files::{
    commands::{release, save_to_path},
    disk_state::DiskState,
    FileError, FileSessions,
};
use std::{
    fs,
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};

pub(super) struct Fixture {
    pub(super) folder: tempfile::TempDir,
    pub(super) state: WorkspaceSessions,
    pub(super) files: FileSessions,
    pub(super) disk: DiskState,
    pub(super) root: super::session::WorkspaceInfo,
    pub(super) node: String,
}

impl Fixture {
    pub(super) fn new() -> Self {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("file.txt"), b"\xef\xbb\xbfbody\r\n").unwrap();
        let state = WorkspaceSessions::default();
        let root = select(&state, folder.path());
        let id = node(&state, &root, "file.txt");
        Self {
            folder,
            state,
            files: FileSessions::default(),
            disk: DiskState::default(),
            root,
            node: id,
        }
    }
    pub(super) fn prepare(&self) -> TrashPreparation {
        self.state
            .prepare_trash(&self.files, &self.root.id, &self.node)
            .unwrap()
    }
    pub(super) fn open(&self) -> crate::files::DocumentFile {
        self.state
            .open_file(&self.files, &self.root.id, &self.node)
            .unwrap()
    }
    pub(super) fn cancel(&self, plan: &TrashPreparation, ids: &[String]) {
        self.state
            .cancel_trash(
                &self.files,
                &self.disk,
                &plan.workspace_id,
                &plan.node_id,
                &plan.operation_id,
                ids,
            )
            .unwrap();
    }
}

#[test]
fn prepare_has_native_ids_and_versions_without_moving_or_changing_baselines() {
    let f = Fixture::new();
    let document = f.open();
    let before = f.files.0.lock().unwrap()[&document.id].clone();
    let plan = f.prepare();
    assert_eq!(
        plan.affected_document_ids,
        std::slice::from_ref(&document.id)
    );
    assert_eq!(plan.documents[0].version, document.version);
    assert_eq!(plan.documents[0].path, document.path);
    assert!(uuid::Uuid::parse_str(&plan.operation_id).is_ok());
    let after = f.files.0.lock().unwrap()[&document.id].clone();
    assert!(Arc::ptr_eq(&before.saved_text, &after.saved_text));
    assert!(PathBuf::from(document.path).exists());
    assert_eq!(
        f.state
            .prepare_trash(&f.files, &f.root.id, &f.node)
            .err()
            .unwrap()
            .code,
        "workspaceTrashBusy"
    );
    f.cancel(&plan, &[]);
    assert!(f.state.prepare_trash(&f.files, &f.root.id, &f.node).is_ok());
}

#[test]
fn commit_rechecks_original_and_newly_opened_documents_before_calling_adapter() {
    for open_before in [true, false] {
        let f = Fixture::new();
        if open_before {
            f.open();
        }
        let plan = f.prepare();
        if !open_before {
            f.open();
        }
        let error = f
            .state
            .trash_with(
                &f.files,
                &f.disk,
                &f.root.id,
                &f.node,
                &plan.operation_id,
                |_, _, _| panic!("open document must block trash"),
            )
            .err()
            .unwrap();
        assert_eq!(error.code, "workspaceTrashOpenDocuments");
        assert!(f.folder.path().join("file.txt").exists());
        assert_eq!(
            f.state
                .trash_with(
                    &f.files,
                    &f.disk,
                    &f.root.id,
                    &f.node,
                    &plan.operation_id,
                    |_, _, _| panic!()
                )
                .err()
                .unwrap()
                .code,
            "workspaceTrashExpired"
        );
        f.cancel(&plan, &[]);
    }
}

#[test]
fn successful_simulated_recovery_prunes_nodes_only_after_confirmation_and_is_single_use() {
    let f = Fixture::new();
    let document = f.open();
    let plan = f.prepare();
    release(&f.files, &f.disk, &document.id, true).unwrap();
    let recovered = tempfile::tempdir().unwrap();
    // The mock adapter returns an actual path, like a system receipt. macOS
    // tempfile paths may include the /var alias, which is deliberately rejected.
    let destination = recovered
        .path()
        .canonicalize()
        .unwrap()
        .join("recovered.txt");
    let result = f
        .state
        .trash_with(
            &f.files,
            &f.disk,
            &f.root.id,
            &f.node,
            &plan.operation_id,
            |path, dir, _| {
                assert!(!dir);
                fs::rename(path, &destination).unwrap();
                Ok(TrashReceipt {
                    destination: Some(destination.clone()),
                })
            },
        )
        .unwrap();
    assert!(
        result.trashed && result.confirmed && result.warning.is_none(),
        "{result:?}"
    );
    assert_eq!(fs::read(&destination).unwrap(), b"\xef\xbb\xbfbody\r\n");
    assert_eq!(
        result.affected_document_ids,
        std::slice::from_ref(&document.id)
    );
    assert!(!f
        .state
        .lock()
        .unwrap()
        .workspace
        .as_ref()
        .unwrap()
        .nodes
        .contains_key(&f.node));
    assert_eq!(
        f.state
            .trash_with(
                &f.files,
                &f.disk,
                &f.root.id,
                &f.node,
                &plan.operation_id,
                |_, _, _| panic!()
            )
            .err()
            .unwrap()
            .code,
        "workspaceTrashExpired"
    );
    assert_eq!(
        f.state
            .cancel_trash(
                &f.files,
                &f.disk,
                &f.root.id,
                &f.node,
                &plan.operation_id,
                &[document.id]
            )
            .err()
            .unwrap()
            .code,
        "workspaceTrashExpired"
    );
    assert!(f.files.0.lock().unwrap().is_empty());
}

#[test]
fn directory_collects_all_registered_descendants_using_real_component_boundaries() {
    let f = Fixture::new();
    fs::create_dir_all(f.folder.path().join("dir/sub")).unwrap();
    fs::create_dir(f.folder.path().join("dir-other")).unwrap();
    fs::write(f.folder.path().join("dir/sub/child.txt"), "child").unwrap();
    fs::write(f.folder.path().join("dir-other/keep.txt"), "keep").unwrap();
    let dir = node(&f.state, &f.root, "dir");
    let other = node(&f.state, &f.root, "dir-other");
    let sub = f
        .state
        .list_directory(&f.root.id, &dir, 200, None)
        .unwrap()
        .entries[0]
        .id
        .clone();
    let child = f
        .state
        .list_directory(&f.root.id, &sub, 200, None)
        .unwrap()
        .entries[0]
        .id
        .clone();
    let keep = f
        .state
        .list_directory(&f.root.id, &other, 200, None)
        .unwrap()
        .entries[0]
        .id
        .clone();
    let document = f.state.open_file(&f.files, &f.root.id, &child).unwrap();
    let retained = f.state.open_file(&f.files, &f.root.id, &keep).unwrap();
    let plan = f.state.prepare_trash(&f.files, &f.root.id, &dir).unwrap();
    assert_eq!(
        plan.affected_document_ids,
        std::slice::from_ref(&document.id)
    );
    release(&f.files, &f.disk, &document.id, false).unwrap();
    let recovered = tempfile::tempdir().unwrap();
    let destination = recovered.path().canonicalize().unwrap().join("directory");
    let result = f
        .state
        .trash_with(
            &f.files,
            &f.disk,
            &f.root.id,
            &dir,
            &plan.operation_id,
            |path, directory, _| {
                assert!(directory);
                fs::rename(path, &destination).unwrap();
                Ok(TrashReceipt {
                    destination: Some(destination),
                })
            },
        )
        .unwrap();
    assert!(result.confirmed, "{result:?}");
    let session = f.state.lock().unwrap();
    let workspace = session.workspace.as_ref().unwrap();
    for id in [&dir, &sub, &child] {
        assert!(!workspace.nodes.contains_key(id));
    }
    for id in [&other, &keep] {
        assert!(workspace.nodes.contains_key(id));
    }
    assert!(f.files.0.lock().unwrap().contains_key(&retained.id));
}

#[test]
fn cancel_restores_only_retained_released_ids_with_baseline_bom_and_normal_save_ability() {
    let f = Fixture::new();
    let document = f.open();
    let before = f.files.0.lock().unwrap()[&document.id].clone();
    let plan = f.prepare();
    release(&f.files, &f.disk, &document.id, true).unwrap();
    assert_eq!(f.files.1.lock().unwrap().len(), 1);
    f.cancel(&plan, std::slice::from_ref(&document.id));
    let after = f.files.0.lock().unwrap()[&document.id].clone();
    assert!(Arc::ptr_eq(&before.saved_text, &after.saved_text));
    assert!(after.bom);
    assert_eq!(after.encoding, before.encoding);
    assert_eq!(after.version, before.version);
    assert!(!after.path_uncertain);
    assert!(f.files.1.lock().unwrap().is_empty());
    let saved = save_to_path(
        &f.files,
        &history(f.folder.path()),
        save_request(&document.id, &document.version, "new\r\n", false),
        Some(before.path.clone()),
        false,
    )
    .unwrap()
    .unwrap();
    assert_eq!(saved.id, document.id);
    assert_eq!(fs::read(before.path).unwrap(), b"\xef\xbb\xbfnew\r\n");
}

#[test]
fn cancel_does_not_restore_closed_documents_or_overwrite_a_newer_native_record() {
    let f = Fixture::new();
    let document = f.open();
    let plan = f.prepare();
    release(&f.files, &f.disk, &document.id, true).unwrap();
    f.cancel(&plan, &[]);
    assert!(f.files.0.lock().unwrap().is_empty());
    assert_eq!(f.files.1.lock().unwrap().len(), 1);
    let reopened = f.open();
    let plan = f.prepare();
    let mut records = f.files.0.lock().unwrap();
    records.get_mut(&reopened.id).unwrap().version = "newer-version".into();
    drop(records);
    f.cancel(&plan, std::slice::from_ref(&reopened.id));
    assert_eq!(
        f.files.0.lock().unwrap()[&reopened.id].version,
        "newer-version"
    );
}

#[test]
fn expired_and_failed_preparations_still_allow_cancel_restore_without_reusing_execution() {
    let f = Fixture::new();
    let document = f.open();
    let plan = f.prepare();
    release(&f.files, &f.disk, &document.id, false).unwrap();
    f.state
        .lock()
        .unwrap()
        .trash_plan
        .as_mut()
        .unwrap()
        .prepared_at = Instant::now() - PREPARATION_LIFETIME - Duration::from_secs(1);
    assert_eq!(
        f.state
            .trash_with(
                &f.files,
                &f.disk,
                &f.root.id,
                &f.node,
                &plan.operation_id,
                |_, _, _| panic!()
            )
            .err()
            .unwrap()
            .code,
        "workspaceTrashExpired"
    );
    f.cancel(&plan, std::slice::from_ref(&document.id));
    assert!(!f.files.0.lock().unwrap()[&document.id].path_uncertain);
    let plan = f.prepare();
    release(&f.files, &f.disk, &document.id, false).unwrap();
    assert_eq!(
        f.state
            .trash_with(
                &f.files,
                &f.disk,
                &f.root.id,
                &f.node,
                &plan.operation_id,
                |_, _, _| Err(FileError::new("workspaceTrashUnsupported", "test volume"))
            )
            .err()
            .unwrap()
            .code,
        "workspaceTrashUnsupported"
    );
    assert!(f.folder.path().join("file.txt").exists());
    f.cancel(&plan, std::slice::from_ref(&document.id));
    assert!(!f.files.0.lock().unwrap()[&document.id].path_uncertain);
}

#[test]
fn foreign_restore_ids_and_stale_cancel_cannot_overwrite_or_consume_the_current_plan() {
    let f = Fixture::new();
    let plan = f.prepare();
    assert_eq!(
        f.state
            .cancel_trash(
                &f.files,
                &f.disk,
                &f.root.id,
                &f.node,
                &plan.operation_id,
                &["foreign".into()]
            )
            .err()
            .unwrap()
            .code,
        "workspaceTrashExpired"
    );
    f.state
        .cancel_trash(
            &f.files,
            &f.disk,
            &f.root.id,
            &f.node,
            "wrong-operation",
            &[],
        )
        .unwrap();
    assert_eq!(
        f.state
            .lock()
            .unwrap()
            .trash_plan
            .as_ref()
            .unwrap()
            .operation_id,
        plan.operation_id
    );
    assert_eq!(
        f.state
            .trash_with(
                &f.files,
                &f.disk,
                &f.root.id,
                &f.node,
                "wrong-operation",
                |_, _, _| panic!()
            )
            .err()
            .unwrap()
            .code,
        "workspaceTrashExpired"
    );
    f.cancel(&plan, &[]);
}

#[test]
fn root_and_unregistered_nodes_are_rejected_without_preparing_an_operation() {
    let f = Fixture::new();
    for id in [
        &f.root.root_id,
        &"unregistered".into(),
        &"../outside".into(),
    ] {
        assert_eq!(
            f.state
                .prepare_trash(&f.files, &f.root.id, id)
                .err()
                .unwrap()
                .code,
            "workspaceNode"
        );
    }
    assert!(f.state.lock().unwrap().trash_plan.is_none());
}

#[test]
fn root_switch_invalidates_commit_but_does_not_drop_retained_document_restore() {
    let f = Fixture::new();
    let document = f.open();
    let plan = f.prepare();
    release(&f.files, &f.disk, &document.id, true).unwrap();
    let other = tempfile::tempdir().unwrap();
    select(&f.state, other.path());
    assert_eq!(
        f.state
            .trash_with(
                &f.files,
                &f.disk,
                &f.root.id,
                &f.node,
                &plan.operation_id,
                |_, _, _| panic!()
            )
            .err()
            .unwrap()
            .code,
        "workspaceChanged"
    );
    f.cancel(&plan, std::slice::from_ref(&document.id));
    assert!(f.files.0.lock().unwrap().contains_key(&document.id));
    assert!(!f.files.0.lock().unwrap()[&document.id].path_uncertain);
}

#[test]
fn disk_content_change_cancels_trash_and_restore_requires_save_as_without_reading_new_text() {
    let f = Fixture::new();
    let document = f.open();
    let before = f.files.0.lock().unwrap()[&document.id].clone();
    let plan = f.prepare();
    release(&f.files, &f.disk, &document.id, false).unwrap();
    fs::write(&before.path, "external content of a different length").unwrap();
    assert_eq!(
        f.state
            .trash_with(
                &f.files,
                &f.disk,
                &f.root.id,
                &f.node,
                &plan.operation_id,
                |_, _, _| panic!()
            )
            .err()
            .unwrap()
            .code,
        "workspaceChanged"
    );
    f.cancel(&plan, std::slice::from_ref(&document.id));
    let restored = f.files.0.lock().unwrap()[&document.id].clone();
    assert!(restored.path_uncertain);
    assert!(Arc::ptr_eq(&before.saved_text, &restored.saved_text));
    let snapshots = history(f.folder.path());
    assert_eq!(
        save_to_path(
            &f.files,
            &snapshots,
            save_request(&document.id, &document.version, "retained body", false),
            Some(before.path.clone()),
            false
        )
        .err()
        .unwrap()
        .code,
        "workspaceTrashIncomplete"
    );
    assert_eq!(
        fs::read_to_string(&before.path).unwrap(),
        "external content of a different length"
    );
    let destination = f.folder.path().join("recovery.txt");
    save_to_path(
        &f.files,
        &snapshots,
        save_request(&document.id, &document.version, "retained body", true),
        Some(destination.clone()),
        true,
    )
    .unwrap()
    .unwrap();
    // A new UTF-8 destination follows the existing Save As rule: no BOM.
    assert_eq!(fs::read(destination).unwrap(), b"retained body");
    let after = f.files.0.lock().unwrap()[&document.id].clone();
    assert!(!after.path_uncertain);
    assert_eq!(after.path_uncertain_code, "workspaceRenameIncomplete");
}

#[test]
fn adapter_failure_never_deletes_or_removes_nodes_and_does_not_reopen_closed_tabs() {
    let f = Fixture::new();
    let document = f.open();
    let plan = f.prepare();
    release(&f.files, &f.disk, &document.id, true).unwrap();
    assert_eq!(
        f.state
            .trash_with(
                &f.files,
                &f.disk,
                &f.root.id,
                &f.node,
                &plan.operation_id,
                |_, _, _| Err(FileError::new(
                    "workspaceTrashUnavailable",
                    "simulated permission failure"
                ))
            )
            .err()
            .unwrap()
            .code,
        "workspaceTrashUnavailable"
    );
    assert!(f.folder.path().join("file.txt").exists());
    assert!(f
        .state
        .lock()
        .unwrap()
        .workspace
        .as_ref()
        .unwrap()
        .nodes
        .contains_key(&f.node));
    f.cancel(&plan, &[]);
    assert!(f.files.0.lock().unwrap().is_empty());
}

#[test]
fn success_without_moving_or_with_an_unrelated_receipt_cannot_prune_nodes() {
    for wrong_receipt in [true, false] {
        let f = Fixture::new();
        let plan = f.prepare();
        let recovered = tempfile::tempdir().unwrap();
        let recovery_path = recovered.path().canonicalize().unwrap();
        let actual = recovery_path.join("actual.txt");
        let wrong = recovery_path.join("wrong.txt");
        fs::write(&wrong, "not source").unwrap();
        let result = f
            .state
            .trash_with(
                &f.files,
                &f.disk,
                &f.root.id,
                &f.node,
                &plan.operation_id,
                |path, _, _| {
                    if wrong_receipt {
                        fs::rename(path, &actual).unwrap();
                    }
                    Ok(TrashReceipt {
                        destination: Some(wrong),
                    })
                },
            )
            .unwrap();
        assert!(!result.confirmed);
        assert_eq!(result.warning.unwrap().code, "workspaceTrashIncomplete");
        assert!(f
            .state
            .lock()
            .unwrap()
            .workspace
            .as_ref()
            .unwrap()
            .nodes
            .contains_key(&f.node));
        f.cancel(&plan, &[]);
    }
}

#[test]
fn system_error_after_a_move_remains_incomplete_and_retained_model_can_only_save_as() {
    let f = Fixture::new();
    let document = f.open();
    let plan = f.prepare();
    release(&f.files, &f.disk, &document.id, false).unwrap();
    let recovered = tempfile::tempdir().unwrap();
    let result = f
        .state
        .trash_with(
            &f.files,
            &f.disk,
            &f.root.id,
            &f.node,
            &plan.operation_id,
            |path, _, _| {
                fs::rename(path, recovered.path().join("saved.txt")).unwrap();
                Err(FileError::new(
                    "workspaceTrashUnavailable",
                    "simulated late error",
                ))
            },
        )
        .unwrap();
    assert!(!result.confirmed && !result.trashed);
    assert_eq!(result.warning.unwrap().code, "workspaceTrashIncomplete");
    f.cancel(&plan, std::slice::from_ref(&document.id));
    assert_eq!(
        f.files.0.lock().unwrap()[&document.id]
            .require_safe_path()
            .err()
            .unwrap()
            .code,
        "workspaceTrashIncomplete"
    );
}
