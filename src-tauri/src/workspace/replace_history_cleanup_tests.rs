// Real interrupted deletion and identity-substitution regressions. All source
// files remain small and are never changed by the cleanup implementation.
use super::{checksum, commit, intent, setup};
use crate::{
    files::FileError,
    workspace::{
        replace_backup_models::BackupFileState,
        replace_history_cleanup_marker::save_marker_for_test,
        replace_history_cleanup_state::CleanupState,
        replace_history_prune::{delete_with_hook, CleanupStage},
    },
};
use std::{
    fs,
    sync::atomic::{AtomicBool, Ordering},
};

#[test]
fn hash_then_same_inode_edit_is_rejected_before_reopen() {
    for boundary in [0, 1, 2] {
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
        let mut changed = false;
        let result = delete_with_hook(
            &mut run,
            &plan.scope,
            &AtomicBool::new(false),
            || {},
            |stage| {
                let target = match boundary {
                    0 => CleanupStage::AfterHash(0),
                    1 => CleanupStage::AfterOpen(0),
                    _ => CleanupStage::BeforeUnlink(0),
                };
                if stage == target {
                    fs::write(&backup, b"external longer edit").unwrap();
                    changed = true;
                }
                Ok(())
            },
        );
        assert!(changed && result.is_err());
        assert_eq!(fs::read(&backup).unwrap(), b"external longer edit");
        assert!(run.directory.join("manifest.json").exists());
        assert_eq!(
            fs::read(plan.scope.root_path.join("file.txt")).unwrap(),
            b"a"
        );
    }
}

#[test]
fn cancellation_after_unlink_before_progress_restarts_from_saved_removing_intent() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let cancel = AtomicBool::new(false);
    let result = delete_with_hook(
        &mut run,
        &plan.scope,
        &cancel,
        || {},
        |stage| {
            if stage == CleanupStage::AfterUnlink(0) {
                cancel.store(true, Ordering::Release);
            }
            Ok(())
        },
    );
    assert_eq!(result.err().unwrap().code, "workspaceSearchCancelled");
    assert_eq!(
        run.record.cleanup_intent.as_ref().unwrap().files[0].state,
        CleanupState::Removing
    );
    let backup = store.path.join(
        run.record.files[0]
            .backup_node
            .as_ref()
            .unwrap()
            .to_node()
            .unwrap()
            .relative,
    );
    assert!(!backup.exists());
    let directory = run.directory.clone();
    drop(run);
    let result = store
        .prune_history(&plan.scope, &AtomicBool::new(false), 0)
        .unwrap();
    assert_eq!(result.pruned_runs, 1);
    assert!(result.warnings.is_empty());
    assert!(!directory.exists());
    assert_eq!(
        fs::read(plan.scope.root_path.join("file.txt")).unwrap(),
        b"a"
    );
}

#[test]
fn io_after_unlink_before_progress_restarts_without_adopting_arbitrary_missing() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let result = delete_with_hook(
        &mut run,
        &plan.scope,
        &AtomicBool::new(false),
        || {},
        |stage| {
            if stage == CleanupStage::AfterUnlink(0) {
                return Err(FileError::new("io", "injected after unlink"));
            }
            Ok(())
        },
    );
    assert_eq!(result.err().unwrap().code, "io");
    let directory = run.directory.clone();
    drop(run);
    let result = store
        .clear_history(&plan.scope, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(result.pruned_runs, 1);
    assert!(result.warnings.is_empty());
    assert!(!directory.exists());
}

#[test]
fn unapproved_missing_item_during_existing_cleanup_intent_stays_quarantined() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let result = delete_with_hook(
        &mut run,
        &plan.scope,
        &AtomicBool::new(false),
        || {},
        |stage| {
            if stage == CleanupStage::AfterIntent {
                return Err(FileError::new("io", "stop before any Removing state"));
            }
            Ok(())
        },
    );
    assert!(result.is_err());
    let backup = store.path.join(
        run.record.files[0]
            .backup_node
            .as_ref()
            .unwrap()
            .to_node()
            .unwrap()
            .relative,
    );
    fs::remove_file(&backup).unwrap();
    let directory = run.directory.clone();
    drop(run);
    let result = store
        .clear_history(&plan.scope, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(result.pruned_runs, 0);
    assert!(!result.warnings.is_empty());
    assert!(directory.join("manifest.json").exists());
}

#[test]
fn removed_name_recreated_with_new_identity_and_unknown_extra_are_preserved() {
    for extra in [false, true] {
        let (_dir, plan, store) = setup();
        let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
        run.finish(false, None).unwrap();
        let result = delete_with_hook(
            &mut run,
            &plan.scope,
            &AtomicBool::new(false),
            || {},
            |stage| {
                if stage == CleanupStage::AfterProgress(0) {
                    return Err(FileError::new("io", "stop after persisted Removed"));
                }
                Ok(())
            },
        );
        assert!(result.is_err());
        let path = if extra {
            run.directory.join("unregistered.txt")
        } else {
            store.path.join(
                run.record.files[0]
                    .backup_node
                    .as_ref()
                    .unwrap()
                    .to_node()
                    .unwrap()
                    .relative,
            )
        };
        fs::write(&path, b"new external data").unwrap();
        let directory = run.directory.clone();
        drop(run);
        let result = store
            .clear_history(&plan.scope, &AtomicBool::new(false))
            .unwrap();
        assert_eq!(result.pruned_runs, 0);
        assert!(!result.warnings.is_empty());
        assert_eq!(fs::read(&path).unwrap(), b"new external data");
        assert!(directory.join("manifest.json").exists());
    }
}

#[test]
fn canceled_empty_files_directory_removal_is_resumable_from_saved_directory_intent() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let cancel = AtomicBool::new(false);
    let result = delete_with_hook(
        &mut run,
        &plan.scope,
        &cancel,
        || {},
        |stage| {
            if stage == CleanupStage::AfterFilesDirectoryRemoved {
                cancel.store(true, Ordering::Release);
            }
            Ok(())
        },
    );
    assert_eq!(result.err().unwrap().code, "workspaceSearchCancelled");
    assert_eq!(
        run.record.cleanup_intent.as_ref().unwrap().directory_state,
        CleanupState::Removing
    );
    assert!(!run.directory.join("files").exists());
    let directory = run.directory.clone();
    drop(run);
    let result = store
        .clear_history(&plan.scope, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(result.pruned_runs, 1);
    assert!(!directory.exists());
}

#[test]
fn final_marker_recovers_missing_manifest_and_exact_empty_run_directory() {
    for remove_directory in [false, true] {
        let (_dir, plan, store) = setup();
        let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
        run.finish(false, None).unwrap();
        let result = delete_with_hook(
            &mut run,
            &plan.scope,
            &AtomicBool::new(false),
            || {},
            |stage| {
                if stage == CleanupStage::AfterFilesDirectoryRemoved {
                    return Err(FileError::new("io", "stop before final phase"));
                }
                Ok(())
            },
        );
        assert!(result.is_err());
        let mut next = run.record.clone();
        next.cleanup_intent.as_mut().unwrap().directory_state = CleanupState::Removed;
        run.persist_record(next).unwrap();
        let marker = save_marker_for_test(&run).unwrap();
        let directory = run.directory.clone();
        fs::remove_file(directory.join("manifest.json")).unwrap();
        if remove_directory {
            fs::remove_dir(&directory).unwrap();
        }
        drop(run);
        let result = store
            .clear_history(&plan.scope, &AtomicBool::new(false))
            .unwrap();
        assert_eq!(result.pruned_runs, 1);
        assert!(result.warnings.is_empty());
        assert!(!directory.exists());
        assert!(!store.path.join(marker).exists());
    }
}

#[test]
fn final_marker_refuses_replaced_run_directory_and_preserves_replacement() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let result = delete_with_hook(
        &mut run,
        &plan.scope,
        &AtomicBool::new(false),
        || {},
        |stage| {
            if stage == CleanupStage::AfterFilesDirectoryRemoved {
                return Err(FileError::new("io", "stop"));
            }
            Ok(())
        },
    );
    assert!(result.is_err());
    let mut next = run.record.clone();
    next.cleanup_intent.as_mut().unwrap().directory_state = CleanupState::Removed;
    run.persist_record(next).unwrap();
    let marker = save_marker_for_test(&run).unwrap();
    let directory = run.directory.clone();
    fs::rename(&directory, store.path.join("moved-run")).unwrap();
    fs::create_dir(&directory).unwrap();
    fs::write(directory.join("external.txt"), b"external data").unwrap();
    drop(run);
    let result = store
        .clear_history(&plan.scope, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(result.pruned_runs, 0);
    assert!(!result.warnings.is_empty());
    assert_eq!(
        fs::read(directory.join("external.txt")).unwrap(),
        b"external data"
    );
    assert!(store.path.join(marker).exists());
}

#[test]
fn load_rejects_replaced_run_before_reconcile_can_rewrite_its_manifest() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    let node = intent(&plan, b"new", "replacement.tmp");
    run.mark_write_intent(0, &node, &checksum(b"new")).unwrap();
    commit(&plan, "replacement.tmp");
    let id = run.record.id.clone();
    let manifest = fs::read(run.directory.join("manifest.json")).unwrap();
    let directory = run.directory.clone();
    drop(run);
    fs::rename(&directory, store.path.join("old-run")).unwrap();
    fs::create_dir(&directory).unwrap();
    fs::write(directory.join("manifest.json"), &manifest).unwrap();
    assert_eq!(
        store
            .load_run(&plan.scope, &id, &AtomicBool::new(false))
            .err()
            .unwrap()
            .code,
        "workspaceReplaceBackupCorrupt"
    );
    assert_eq!(fs::read(directory.join("manifest.json")).unwrap(), manifest);
    assert_eq!(
        fs::read(plan.scope.root_path.join("file.txt")).unwrap(),
        b"new"
    );
}

#[test]
fn new_record_storage_identity_rejects_replaced_store_even_when_original_run_is_moved_into_it() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let id = run.record.id.clone();
    let manifest = fs::read(run.directory.join("manifest.json")).unwrap();
    drop(run);
    let old_store = store.path.with_file_name("old-store");
    fs::rename(&store.path, &old_store).unwrap();
    fs::create_dir(&store.path).unwrap();
    fs::rename(old_store.join(&id), store.path.join(&id)).unwrap();
    assert_eq!(
        store
            .load_run(&plan.scope, &id, &AtomicBool::new(false))
            .err()
            .unwrap()
            .code,
        "workspaceReplaceBackupCorrupt"
    );
    assert_eq!(
        fs::read(store.path.join(id).join("manifest.json")).unwrap(),
        manifest
    );
}

#[test]
fn legacy_identity_anchors_load_but_unanchored_early_record_is_read_only_diagnostic() {
    for early in [false, true] {
        let (_dir, plan, store) = setup();
        let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
        if !early {
            run.finish(false, None).unwrap();
        }
        let id = run.record.id.clone();
        let path = run.directory.join("manifest.json");
        let mut json = serde_json::to_value(&run.record).unwrap();
        drop(run);
        for field in ["storageIdentity", "runNode", "filesNode", "cleanupIntent"] {
            json.as_object_mut().unwrap().remove(field);
        }
        if early {
            json["files"] = serde_json::json!([]);
            json["prepared"] = false.into();
            json["replacementNode"] = serde_json::Value::Null;
        }
        let bytes = serde_json::to_vec(&json).unwrap();
        fs::write(&path, &bytes).unwrap();
        let loaded = store.load_run(&plan.scope, &id, &AtomicBool::new(false));
        if early {
            assert_eq!(loaded.err().unwrap().code, "workspaceReplaceBackupCorrupt");
        } else {
            assert_eq!(
                loaded.unwrap().record.files[0].state,
                BackupFileState::BackedUp
            );
        }
        assert_eq!(fs::read(path).unwrap(), bytes);
    }
}

#[cfg(unix)]
#[test]
fn real_manifest_permission_error_after_unlink_can_resume_saved_intent() {
    use std::os::unix::fs::PermissionsExt;
    // File permission denial cannot be induced when the test itself is root.
    if unsafe { libc::geteuid() } == 0 {
        return;
    }
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    let directory = run.directory.clone();
    let result = delete_with_hook(
        &mut run,
        &plan.scope,
        &AtomicBool::new(false),
        || {},
        |stage| {
            if stage == CleanupStage::AfterUnlink(0) {
                fs::set_permissions(&directory, fs::Permissions::from_mode(0o500)).unwrap();
            }
            Ok(())
        },
    );
    fs::set_permissions(&directory, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(result.is_err());
    assert_eq!(
        run.record.cleanup_intent.as_ref().unwrap().files[0].state,
        CleanupState::Removing
    );
    let backup = store.path.join(
        run.record.files[0]
            .backup_node
            .as_ref()
            .unwrap()
            .to_node()
            .unwrap()
            .relative,
    );
    assert!(!backup.exists());
    drop(run);
    let result = store
        .clear_history(&plan.scope, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(result.pruned_runs, 1);
    assert!(result.warnings.is_empty());
    assert!(!directory.exists());
}

#[test]
fn same_bytes_at_new_marker_inode_cannot_authorize_final_directory_removal() {
    let (_dir, plan, store) = setup();
    let mut run = store.prepare(&plan, &AtomicBool::new(false)).unwrap();
    run.finish(false, None).unwrap();
    assert!(delete_with_hook(
        &mut run,
        &plan.scope,
        &AtomicBool::new(false),
        || {},
        |stage| {
            if stage == CleanupStage::AfterFilesDirectoryRemoved {
                return Err(FileError::new("io", "stop"));
            }
            Ok(())
        }
    )
    .is_err());
    let mut next = run.record.clone();
    next.cleanup_intent.as_mut().unwrap().directory_state = CleanupState::Removed;
    run.persist_record(next).unwrap();
    let marker = store.path.join(save_marker_for_test(&run).unwrap());
    let bytes = fs::read(&marker).unwrap();
    fs::rename(&marker, store.path.join("untrusted-old-marker.json")).unwrap();
    fs::write(&marker, bytes).unwrap();
    let directory = run.directory.clone();
    drop(run);
    let result = store
        .clear_history(&plan.scope, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(result.pruned_runs, 0);
    assert!(!result.warnings.is_empty());
    assert!(directory.join("manifest.json").exists());
    assert!(marker.exists());
}
