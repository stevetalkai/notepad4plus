use super::{
    tests::{entries, select},
    WorkspaceSessions,
};
use crate::files::FileSessions;
use std::{fs, path::PathBuf};

fn prepared() -> (tempfile::TempDir, PathBuf, PathBuf, String) {
    let folder = tempfile::tempdir().unwrap();
    let base = folder.path().canonicalize().unwrap();
    let path = base.join("records.json");
    let root = base.join("root");
    fs::create_dir(&root).unwrap();
    let state = WorkspaceSessions::load(path.clone());
    let info = select(&state, &root);
    (folder, path, root, info.record_id)
}

#[test]
fn normal_restoration_reuses_record_identity_and_repeated_restore_keeps_root_identity() {
    let (_folder, path, root_path, record_id) = prepared();
    let state = WorkspaceSessions::load(path);
    let restored = state.restore().unwrap();
    assert!(restored.warning.is_none());
    let root = restored.root.unwrap();
    assert_eq!(root.path, root_path.to_string_lossy());
    assert_eq!(root.record_id, record_id);
    assert_eq!(state.restore().unwrap().root.unwrap().id, root.id);
    assert_eq!(state.list_records().unwrap().recent[0].id, record_id);
    let value = serde_json::to_value(root).unwrap();
    assert!(value.get("recordId").is_some());
    assert!(value.get("rootId").is_some());
    assert!(value.get("record_id").is_none());
}

#[test]
fn release_and_drop_preserve_last_but_explicit_close_clears_last_only() {
    let (_folder, path, root_path, record_id) = prepared();
    let state = WorkspaceSessions::load(path.clone());
    let root = state.restore().unwrap().root.unwrap();
    state.toggle_favorite(&root.id).unwrap();
    state.release(&root.id).unwrap();
    assert!(state.lock().unwrap().info().is_none());
    assert_eq!(state.lock().unwrap().records.last().unwrap().id, record_id);
    drop(state);
    let state = WorkspaceSessions::load(path.clone());
    let root = state.restore().unwrap().root.unwrap();
    assert_eq!(root.record_id, record_id);
    state.close(&root.id).unwrap();
    let state = WorkspaceSessions::load(path);
    assert!(state.restore().unwrap().root.is_none());
    let records = state.list_records().unwrap();
    assert_eq!(records.recent[0].path, root_path.to_string_lossy());
    assert_eq!(records.favorites[0].id, record_id);
}

#[test]
fn stale_release_cannot_close_a_new_root_and_null_close_clears_installed_restore() {
    let (folder, path, _, _) = prepared();
    let state = WorkspaceSessions::load(path.clone());
    let old = state.restore().unwrap().root.unwrap();
    let other_path = folder.path().join("other");
    fs::create_dir(&other_path).unwrap();
    let other = select(&state, &other_path);
    state.release(&old.id).unwrap();
    assert_eq!(state.lock().unwrap().info().unwrap().id, other.id);
    assert_eq!(state.close(&old.id).unwrap_err().code, "workspaceChanged");
    assert_eq!(state.lock().unwrap().info().unwrap().id, other.id);
    state.close_optional(None).unwrap();
    assert!(state.lock().unwrap().info().is_none());
    assert!(WorkspaceSessions::load(path)
        .restore()
        .unwrap()
        .root
        .is_none());
}

#[test]
fn closing_or_releasing_a_workspace_never_unregisters_open_documents() {
    let (_folder, path, root_path, _) = prepared();
    fs::write(root_path.join("file.txt"), "kept text").unwrap();
    let state = WorkspaceSessions::load(path);
    let documents = FileSessions::default();
    let root = state.restore().unwrap().root.unwrap();
    let node = entries(&state, &root).remove(0);
    let file = state.open_file(&documents, &root.id, &node.id).unwrap();
    let saved = documents.0.lock().unwrap()[&file.id].saved_text.clone();
    state.release(&root.id).unwrap();
    let reopened = state.open_saved(&root.record_id).unwrap();
    state.close(&reopened.id).unwrap();
    let files = documents.0.lock().unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(&*files[&file.id].saved_text, "kept text");
    assert!(std::sync::Arc::ptr_eq(&saved, &files[&file.id].saved_text));
}

#[test]
fn missing_and_non_directory_restore_clear_last_but_keep_recent_and_favorites() {
    for replacement in [false, true] {
        let (folder, path, root_path, record_id) = prepared();
        let state = WorkspaceSessions::load(path.clone());
        let root = state.restore().unwrap().root.unwrap();
        state.toggle_favorite(&root.id).unwrap();
        state.release(&root.id).unwrap();
        drop(state);
        fs::rename(&root_path, folder.path().join("old-root")).unwrap();
        if replacement {
            fs::write(&root_path, "ordinary file").unwrap();
        }
        let state = WorkspaceSessions::load(path.clone());
        let restored = state.restore().unwrap();
        assert!(restored.root.is_none());
        assert_eq!(restored.warning.unwrap().code, "workspaceRecordUnavailable");
        let records = state.list_records().unwrap();
        assert!(records.warning.is_none());
        assert_eq!(records.recent[0].id, record_id);
        assert_eq!(records.favorites[0].id, record_id);
        assert!(state.lock().unwrap().records.last().is_none());
        assert!(WorkspaceSessions::load(path)
            .lock()
            .unwrap()
            .records
            .last()
            .is_none());
    }
}

#[test]
fn restore_does_not_start_after_cancelled_or_failed_manual_intent() {
    for action in ["cancel", "unknown", "failed-pick", "close"] {
        let (_folder, path, root_path, _) = prepared();
        let state = WorkspaceSessions::load(path);
        match action {
            "cancel" => state.cancel_restore().unwrap(),
            "unknown" => {
                assert_eq!(
                    state.open_saved("unknown").unwrap_err().code,
                    "workspaceRecordMissing"
                );
            }
            "failed-pick" => {
                assert!(state
                    .select(state.begin_pick().unwrap(), &root_path.join("missing"))
                    .is_err());
            }
            "close" => state.close_optional(None).unwrap(),
            _ => unreachable!(),
        }
        assert!(state.restore().unwrap().root.is_none());
        assert!(state.lock().unwrap().info().is_none());
        assert_eq!(
            state.lock().unwrap().records.last().is_none(),
            action == "close"
        );
    }
}

#[test]
fn cancelled_failed_or_null_close_manual_actions_block_late_successful_restore() {
    for action in ["cancel", "cancel-pick", "unknown", "failed-pick", "close"] {
        let (_folder, path, root_path, _) = prepared();
        let state = WorkspaceSessions::load(path);
        let restored = state
            .restore_before_complete(|| match action {
                "cancel" => state.cancel_restore().unwrap(),
                "cancel-pick" => {
                    state.begin_pick().unwrap();
                }
                "unknown" => {
                    assert!(state.open_saved("unknown").is_err());
                }
                "failed-pick" => {
                    assert!(state
                        .select(state.begin_pick().unwrap(), &root_path.join("missing"))
                        .is_err());
                }
                "close" => state.close_optional(None).unwrap(),
                _ => unreachable!(),
            })
            .unwrap();
        assert!(restored.root.is_none());
        assert!(state.lock().unwrap().info().is_none());
        assert_eq!(
            state.lock().unwrap().records.last().is_none(),
            action == "close"
        );
    }
}

#[test]
fn newer_manual_root_survives_late_restore_without_being_returned_as_the_old_result() {
    let (folder, path, _, _) = prepared();
    let other_path = folder.path().join("other");
    fs::create_dir(&other_path).unwrap();
    let state = WorkspaceSessions::load(path);
    let mut manual_root = None;
    let restored = state
        .restore_before_complete(|| {
            manual_root = Some(select(&state, &other_path));
        })
        .unwrap();
    assert!(restored.root.is_none());
    let root = manual_root.unwrap();
    assert_eq!(state.lock().unwrap().info().unwrap().id, root.id);
    assert_eq!(
        state.lock().unwrap().records.last().unwrap().id,
        root.record_id
    );
    assert!(state.restore().unwrap().root.is_none());
    assert!(entries(&state, &root).is_empty());
}

#[test]
fn late_failed_restore_cannot_clear_last_or_publish_old_warnings_after_manual_intent() {
    for action in ["cancel", "switch"] {
        let (folder, path, root_path, record_id) = prepared();
        fs::rename(&root_path, folder.path().join("old-root")).unwrap();
        let other_path = folder.path().join("other");
        fs::create_dir(&other_path).unwrap();
        let state = WorkspaceSessions::load(path);
        let result = state
            .restore_before_complete(|| {
                if action == "cancel" {
                    state.cancel_restore().unwrap();
                } else {
                    select(&state, &other_path);
                }
            })
            .unwrap();
        assert!(result.root.is_none());
        assert!(result.warning.is_none());
        let last = state.lock().unwrap().records.last().unwrap();
        if action == "cancel" {
            assert_eq!(last.id, record_id);
        } else {
            assert_eq!(last.path, other_path.canonicalize().unwrap());
        }
    }
}

#[test]
fn only_registered_ids_can_open_saved_roots_and_each_success_gets_new_session_ids() {
    let (_folder, path, root_path, record_id) = prepared();
    let state = WorkspaceSessions::load(path);
    assert_eq!(
        state
            .open_saved(root_path.to_str().unwrap())
            .unwrap_err()
            .code,
        "workspaceRecordMissing"
    );
    let first = state.open_saved(&record_id).unwrap();
    let second = state.open_saved(&record_id).unwrap();
    assert_ne!(first.id, second.id);
    assert_ne!(first.root_id, second.root_id);
    assert_eq!(first.record_id, second.record_id);
    assert_eq!(state.list_records().unwrap().recent.len(), 1);
}

#[test]
fn removing_a_recent_only_record_before_open_commit_rejects_it_without_replacing_root() {
    let (folder, path, _, record_id) = prepared();
    let state = WorkspaceSessions::load(path);
    let other_path = folder.path().join("other");
    fs::create_dir(&other_path).unwrap();
    let current = select(&state, &other_path);
    let result = state.open_saved_before_complete(&record_id, || {
        state.clear_recent().unwrap();
    });
    assert_eq!(result.unwrap_err().code, "workspaceRecordMissing");
    assert_eq!(state.lock().unwrap().info().unwrap().id, current.id);
    assert_eq!(
        state.lock().unwrap().records.last().unwrap().id,
        current.record_id
    );
}

#[test]
fn stale_open_saved_or_replaced_directory_before_commit_cannot_replace_current_root() {
    let (folder, path, root_path, record_id) = prepared();
    let state = WorkspaceSessions::load(path);
    let current = state.open_saved(&record_id).unwrap();
    let result = state.open_saved_before_complete(&record_id, || {
        state.cancel_restore().unwrap();
    });
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
    assert_eq!(state.lock().unwrap().info().unwrap().id, current.id);
    let result = state.open_saved_before_complete(&record_id, || {
        fs::rename(&root_path, folder.path().join("old-root")).unwrap();
        fs::create_dir(&root_path).unwrap();
    });
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
    assert_eq!(state.lock().unwrap().info().unwrap().id, current.id);
}

#[test]
fn missing_saved_open_preserves_previous_root_and_does_not_clear_last() {
    let (folder, path, root_path, record_id) = prepared();
    let state = WorkspaceSessions::load(path);
    let other_path = folder.path().join("other");
    fs::create_dir(&other_path).unwrap();
    let current = select(&state, &other_path);
    fs::rename(&root_path, folder.path().join("old-root")).unwrap();
    assert_eq!(
        state.open_saved(&record_id).unwrap_err().code,
        "workspaceRecordUnavailable"
    );
    assert_eq!(state.lock().unwrap().info().unwrap().id, current.id);
    assert_eq!(
        state.lock().unwrap().records.last().unwrap().id,
        current.record_id
    );
}

#[test]
fn successful_restore_reports_persistence_failure_without_discarding_usable_root() {
    let (_folder, path, _, record_id) = prepared();
    let state = WorkspaceSessions::load(path.clone());
    let external = b"externally changed configuration";
    fs::write(&path, external).unwrap();
    let restored = state.restore().unwrap();
    assert_eq!(restored.root.unwrap().record_id, record_id);
    assert_eq!(restored.warning.unwrap().code, "workspaceRecordsWrite");
    assert_eq!(
        state.list_records().unwrap().warning.unwrap().code,
        "workspaceRecordsWrite"
    );
    assert_eq!(fs::read(&path).unwrap(), external);
}

#[test]
fn restore_directory_error_has_priority_while_record_write_warning_stays_separate() {
    let (folder, path, root_path, _) = prepared();
    let state = WorkspaceSessions::load(path.clone());
    fs::rename(&root_path, folder.path().join("old-root")).unwrap();
    fs::write(&path, b"externally changed configuration").unwrap();
    let restored = state.restore().unwrap();
    assert!(restored.root.is_none());
    assert_eq!(restored.warning.unwrap().code, "workspaceRecordUnavailable");
    assert_eq!(
        state.list_records().unwrap().warning.unwrap().code,
        "workspaceRecordsWrite"
    );
    assert!(state.lock().unwrap().records.last().is_none());
    assert_eq!(
        fs::read(&path).unwrap(),
        b"externally changed configuration"
    );
}

#[test]
fn bad_configuration_restore_reports_warning_without_modifying_original() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("records.json");
    fs::write(&path, b"not JSON").unwrap();
    let state = WorkspaceSessions::load(path.clone());
    let restored = state.restore().unwrap();
    assert!(restored.root.is_none());
    assert_eq!(restored.warning.unwrap().code, "workspaceRecordsRead");
    state.close_optional(None).unwrap();
    state.clear_recent().unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"not JSON");
}

#[test]
#[cfg(unix)]
fn permission_failure_preserves_last_reports_warning_and_retry_can_open_saved_root() {
    use std::os::unix::fs::PermissionsExt;
    let (_folder, path, root_path, record_id) = prepared();
    fs::set_permissions(&root_path, fs::Permissions::from_mode(0o0)).unwrap();
    let state = WorkspaceSessions::load(path.clone());
    let restored = state.restore().unwrap();
    fs::set_permissions(&root_path, fs::Permissions::from_mode(0o700)).unwrap();
    if unsafe { libc::geteuid() } == 0 {
        return;
    }
    assert!(restored.root.is_none());
    assert_eq!(restored.warning.unwrap().code, "io");
    assert!(state.list_records().unwrap().warning.is_none());
    assert!(state.clear_recent().unwrap().warning.is_none());
    assert_eq!(state.lock().unwrap().records.last().unwrap().id, record_id);
    assert_eq!(
        WorkspaceSessions::load(path)
            .lock()
            .unwrap()
            .records
            .last()
            .unwrap()
            .id,
        record_id
    );
    let opened = state.open_saved(&record_id).unwrap();
    assert_eq!(opened.record_id, record_id);
    assert!(state.list_records().unwrap().warning.is_none());
}

#[test]
#[cfg(unix)]
fn substituted_final_or_ancestor_link_is_rejected_and_does_not_clear_last() {
    use std::os::unix::fs::symlink;
    for ancestor in [false, true] {
        let folder = tempfile::tempdir().unwrap();
        let base = folder.path().canonicalize().unwrap();
        let path = base.join("records.json");
        let parent = base.join("parent");
        fs::create_dir(&parent).unwrap();
        let root_path = parent.join("root");
        fs::create_dir(&root_path).unwrap();
        let state = WorkspaceSessions::load(path.clone());
        let root = select(&state, &root_path);
        state.release(&root.id).unwrap();
        drop(state);
        let target = if ancestor { &parent } else { &root_path };
        let replacement = base.join("replacement");
        fs::rename(target, &replacement).unwrap();
        symlink(&replacement, target).unwrap();
        let state = WorkspaceSessions::load(path);
        let restored = state.restore().unwrap();
        assert!(restored.root.is_none());
        assert_eq!(restored.warning.unwrap().code, "workspaceLink");
        assert_eq!(
            state.lock().unwrap().records.last().unwrap().id,
            root.record_id
        );
        assert_eq!(
            state.open_saved(&root.record_id).unwrap_err().code,
            "workspaceLink"
        );
    }
}
