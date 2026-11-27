use super::{
    rename_tests::{history, node, save_request},
    tests::select,
    trash_platform::TrashReceipt,
    trash_tests::Fixture,
    WorkspaceSessions,
};
use crate::files::{
    commands::{release, save_to_path},
    disk_state::DiskState,
    FileSessions,
};
use std::fs;

#[test]
fn cancel_after_save_as_and_release_requires_explicit_destination_even_with_same_version() {
    use std::sync::Arc;
    let f = Fixture::new();
    let document = f.open();
    let before = f.files.0.lock().unwrap()[&document.id].clone();
    let original_bytes = fs::read(&before.path).unwrap();
    let saved_as = f.folder.path().join("saved-as.txt");
    // An existing destination retains the BOM, so the real Save As produces exactly
    // the same bytes/version while changing the registered path.
    fs::write(&saved_as, &original_bytes).unwrap();
    let plan = f.prepare();
    let snapshots = history(f.folder.path());
    let saved = save_to_path(
        &f.files,
        &snapshots,
        save_request(&document.id, &document.version, &document.text, true),
        Some(saved_as.clone()),
        true,
    )
    .unwrap()
    .unwrap();
    assert_eq!(saved.version, before.version);
    assert_eq!(f.files.0.lock().unwrap()[&document.id].path, saved_as);
    release(&f.files, &f.disk, &document.id, true).unwrap();
    assert_eq!(
        f.files.1.lock().unwrap().back().unwrap(),
        &(document.id.clone(), saved_as.clone())
    );
    f.cancel(&plan, std::slice::from_ref(&document.id));
    let restored = f.files.0.lock().unwrap()[&document.id].clone();
    assert_eq!(restored.path, before.path);
    assert_eq!(restored.version, before.version);
    assert!(Arc::ptr_eq(&before.saved_text, &restored.saved_text));
    assert!(restored.path_uncertain);
    assert_eq!(restored.path_uncertain_code, "workspaceTrashIncomplete");
    assert!(f.files.1.lock().unwrap().is_empty());
    assert!(f.state.lock().unwrap().trash_plan.is_none());
    assert_eq!(
        save_to_path(
            &f.files,
            &snapshots,
            save_request(&document.id, &document.version, "edited body", false),
            Some(before.path.clone()),
            false,
        )
        .err()
        .unwrap()
        .code,
        "workspaceTrashIncomplete"
    );
    assert_eq!(fs::read(&before.path).unwrap(), original_bytes);
    assert_eq!(fs::read(&saved_as).unwrap(), original_bytes);
    let recovery = f.folder.path().join("explicit-recovery.txt");
    save_to_path(
        &f.files,
        &snapshots,
        save_request(&document.id, &document.version, "edited body", true),
        Some(recovery.clone()),
        true,
    )
    .unwrap()
    .unwrap();
    let recovered = f.files.0.lock().unwrap()[&document.id].clone();
    assert_eq!(recovered.path, recovery);
    assert!(!recovered.path_uncertain);
    assert_eq!(fs::read(recovery).unwrap(), b"edited body");
    assert_eq!(fs::read(&before.path).unwrap(), original_bytes);
    assert_eq!(fs::read(saved_as).unwrap(), original_bytes);
}

#[cfg(target_os = "linux")]
#[test]
fn lossy_display_collisions_use_distinct_native_ids_and_only_trash_the_selected_file() {
    use std::{ffi::OsString, os::unix::ffi::OsStringExt};
    let folder = tempfile::tempdir().unwrap();
    let first = OsString::from_vec(b"a\x80.txt".to_vec());
    let second = OsString::from_vec(b"a\x81.txt".to_vec());
    fs::write(folder.path().join(&first), "first").unwrap();
    fs::write(folder.path().join(&second), "second").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let entries = super::tests::entries(&state, &root);
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].name, entries[1].name);
    let files = FileSessions::default();
    let disk = DiskState::default();
    let first_node = state.lock().unwrap().workspace.as_ref().unwrap().node_ids
        [std::path::Path::new(&first)]
    .clone();
    let second_node = state.lock().unwrap().workspace.as_ref().unwrap().node_ids
        [std::path::Path::new(&second)]
    .clone();
    let a = state.open_file(&files, &root.id, &first_node).unwrap();
    let b = state.open_file(&files, &root.id, &second_node).unwrap();
    assert_ne!(a.id, b.id);
    assert_eq!(a.text, "first");
    assert_eq!(b.text, "second");
    let plan = state.prepare_trash(&files, &root.id, &first_node).unwrap();
    assert_eq!(plan.affected_document_ids, std::slice::from_ref(&a.id));
    release(&files, &disk, &a.id, false).unwrap();
    let recovered = tempfile::tempdir().unwrap();
    let destination = recovered.path().canonicalize().unwrap().join("recovered");
    let result = state
        .trash_with(
            &files,
            &disk,
            &root.id,
            &first_node,
            &plan.operation_id,
            |path, _, _| {
                assert_eq!(path.file_name(), Some(first.as_os_str()));
                fs::rename(path, &destination).unwrap();
                Ok(TrashReceipt {
                    destination: Some(destination.clone()),
                })
            },
        )
        .unwrap();
    assert!(result.confirmed);
    assert_eq!(fs::read_to_string(destination).unwrap(), "first");
    assert_eq!(
        fs::read_to_string(folder.path().join(second)).unwrap(),
        "second"
    );
    assert!(files.0.lock().unwrap().contains_key(&b.id));
}

#[cfg(unix)]
#[test]
fn symlink_replacement_and_fifo_are_rejected_before_system_adapter() {
    use std::{
        ffi::CString,
        os::unix::{ffi::OsStrExt, fs::symlink},
    };
    let f = Fixture::new();
    let plan = f.prepare();
    let original = f.folder.path().join("file.txt");
    fs::rename(&original, f.folder.path().join("held.txt")).unwrap();
    symlink("held.txt", &original).unwrap();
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
        "workspaceLink"
    );
    f.cancel(&plan, &[]);
    let fifo = f.folder.path().join("named-pipe");
    let name = CString::new(fifo.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
    // Injecting an ID for a special node cannot turn it into a valid file authority.
    assert!(super::paths::resolve_node(
        &f.state.lock().unwrap().workspace.as_ref().unwrap().root,
        std::path::Path::new("named-pipe")
    )
    .is_err());
}

#[cfg(unix)]
#[test]
fn source_and_ancestor_replacement_before_commit_fail_without_calling_system() {
    for ancestor in [false, true] {
        let f = Fixture::new();
        if ancestor {
            fs::create_dir(f.folder.path().join("dir")).unwrap();
            fs::write(f.folder.path().join("dir/a.txt"), "text").unwrap();
            let dir = node(&f.state, &f.root, "dir");
            let child = f
                .state
                .list_directory(&f.root.id, &dir, 200, None)
                .unwrap()
                .entries[0]
                .id
                .clone();
            let plan = f.state.prepare_trash(&f.files, &f.root.id, &child).unwrap();
            fs::rename(
                f.folder.path().join("dir"),
                f.folder.path().join("held-dir"),
            )
            .unwrap();
            fs::create_dir(f.folder.path().join("dir")).unwrap();
            fs::write(f.folder.path().join("dir/a.txt"), "other").unwrap();
            assert_eq!(
                f.state
                    .trash_with(
                        &f.files,
                        &f.disk,
                        &f.root.id,
                        &child,
                        &plan.operation_id,
                        |_, _, _| panic!()
                    )
                    .err()
                    .unwrap()
                    .code,
                "workspaceChanged"
            );
            f.cancel(&plan, &[]);
        } else {
            let plan = f.prepare();
            fs::rename(
                f.folder.path().join("file.txt"),
                f.folder.path().join("held.txt"),
            )
            .unwrap();
            fs::write(f.folder.path().join("file.txt"), "body").unwrap();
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
            f.cancel(&plan, &[]);
        }
    }
}

#[cfg(unix)]
#[test]
fn root_replaced_after_system_move_is_unconfirmed_and_cannot_restore_an_ordinary_save_path() {
    let parent = tempfile::tempdir().unwrap();
    let original_root = parent.path().join("root");
    fs::create_dir(&original_root).unwrap();
    fs::write(original_root.join("a.txt"), "old body").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, &original_root);
    let id = node(&state, &root, "a.txt");
    let files = FileSessions::default();
    let disk = DiskState::default();
    let document = state.open_file(&files, &root.id, &id).unwrap();
    let plan = state.prepare_trash(&files, &root.id, &id).unwrap();
    release(&files, &disk, &document.id, false).unwrap();
    let destination = parent
        .path()
        .canonicalize()
        .unwrap()
        .join("simulated-recovery.txt");
    let result = state
        .trash_with(
            &files,
            &disk,
            &root.id,
            &id,
            &plan.operation_id,
            |path, _, _| {
                fs::rename(path, &destination).unwrap();
                fs::rename(&original_root, parent.path().join("detached-root")).unwrap();
                fs::create_dir(&original_root).unwrap();
                fs::write(original_root.join("a.txt"), "replacement body").unwrap();
                Ok(TrashReceipt {
                    destination: Some(destination.clone()),
                })
            },
        )
        .unwrap();
    assert!(result.trashed && !result.confirmed);
    assert_eq!(result.warning.unwrap().code, "workspaceTrashIncomplete");
    state
        .cancel_trash(
            &files,
            &disk,
            &root.id,
            &id,
            &plan.operation_id,
            std::slice::from_ref(&document.id),
        )
        .unwrap();
    assert_eq!(
        save_to_path(
            &files,
            &history(parent.path()),
            save_request(&document.id, &document.version, "retained body", false),
            Some(original_root.join("a.txt")),
            false
        )
        .err()
        .unwrap()
        .code,
        "workspaceTrashIncomplete"
    );
    assert_eq!(
        fs::read_to_string(original_root.join("a.txt")).unwrap(),
        "replacement body"
    );
}
