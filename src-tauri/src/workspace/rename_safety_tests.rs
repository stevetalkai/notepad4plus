use super::{
    rename_platform,
    rename_service::move_name_with,
    rename_test_hooks::{with_hook, Stage},
    rename_tests::{history, node, save_request},
    tests::select,
    WorkspaceSessions,
};
use crate::files::{commands::save_to_path, disk_state::DiskState, FileSessions};
use std::{fs, path::Path};

#[test]
fn before_move_source_replacement_is_rejected_without_moving_the_replacement() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("old"), "original").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = node(&state, &root, "old");
    let owned = folder.path().to_owned();
    let result = with_hook(
        Stage::BeforeMove,
        move |_| {
            fs::rename(owned.join("old"), owned.join("original-backup")).unwrap();
            fs::write(owned.join("old"), "replacement").unwrap();
        },
        || {
            state.rename_node(
                &FileSessions::default(),
                &DiskState::default(),
                &root.id,
                &id,
                "new",
            )
        },
    );
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
    assert_eq!(
        fs::read_to_string(folder.path().join("old")).unwrap(),
        "replacement"
    );
    assert!(!folder.path().join("new").exists());
}

#[test]
fn before_move_source_growth_is_rejected_without_moving_or_truncating_content() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("old"), "original").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = node(&state, &root, "old");
    let owned = folder.path().to_owned();
    let result = with_hook(
        Stage::BeforeMove,
        move |_| {
            fs::write(owned.join("old"), "original with later edit").unwrap();
        },
        || {
            state.rename_node(
                &FileSessions::default(),
                &DiskState::default(),
                &root.id,
                &id,
                "new",
            )
        },
    );
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
    assert_eq!(
        fs::read_to_string(folder.path().join("old")).unwrap(),
        "original with later edit"
    );
    assert!(!folder.path().join("new").exists());
}

#[test]
fn a_target_created_at_the_last_precheck_is_rejected_and_never_deleted() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("old"), "original").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = node(&state, &root, "old");
    let owned = folder.path().to_owned();
    let result = with_hook(
        Stage::BeforeMove,
        move |_| {
            fs::write(owned.join("new"), "other program").unwrap();
        },
        || {
            state.rename_node(
                &FileSessions::default(),
                &DiskState::default(),
                &root.id,
                &id,
                "new",
            )
        },
    );
    assert_eq!(result.unwrap_err().code, "workspaceNameExists");
    assert_eq!(
        fs::read_to_string(folder.path().join("new")).unwrap(),
        "other program"
    );
    assert!(folder.path().join("old").exists());
}

#[test]
fn before_move_replaced_ancestor_is_rejected_without_writing_new_or_detached_directory() {
    let folder = tempfile::tempdir().unwrap();
    fs::create_dir(folder.path().join("sub")).unwrap();
    fs::write(folder.path().join("sub/old"), "original").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let sub = node(&state, &root, "sub");
    let id = state
        .list_directory(&root.id, &sub, 200, None)
        .unwrap()
        .entries[0]
        .id
        .clone();
    let owned = folder.path().to_owned();
    let result = with_hook(
        Stage::BeforeMove,
        move |_| {
            fs::rename(owned.join("sub"), owned.join("detached")).unwrap();
            fs::create_dir(owned.join("sub")).unwrap();
            fs::write(owned.join("sub/old"), "replacement").unwrap();
        },
        || {
            state.rename_node(
                &FileSessions::default(),
                &DiskState::default(),
                &root.id,
                &id,
                "new",
            )
        },
    );
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
    assert!(folder.path().join("detached/old").exists());
    assert!(!folder.path().join("sub/new").exists());
}

#[test]
fn destination_replacement_after_move_is_unconfirmed_and_blocks_a_later_normal_save() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("old"), "saved").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = node(&state, &root, "old");
    let files = FileSessions::default();
    let disk = DiskState::default();
    let opened = state.open_file(&files, &root.id, &id).unwrap();
    let owned = folder.path().to_owned();
    let result = with_hook(
        Stage::AfterMove,
        move |_| {
            fs::rename(owned.join("new"), owned.join("moved-original")).unwrap();
            fs::write(owned.join("new"), "impostor").unwrap();
        },
        || state.rename_node(&files, &disk, &root.id, &id, "new"),
    )
    .unwrap();
    assert!(!result.confirmed);
    assert_eq!(result.warning.unwrap().code, "workspaceRenameIncomplete");
    assert!(result.documents.is_empty() && result.nodes.is_empty());
    assert_eq!(result.affected_document_ids, vec![opened.id.clone()]);
    let before = files.0.lock().unwrap()[&opened.id].clone();
    assert_eq!(before.path.to_string_lossy(), opened.path);
    assert!(before.path_uncertain);
    assert_eq!(before.saved_text.as_ref(), "saved");
    assert_eq!(
        save_to_path(
            &files,
            &history(folder.path()),
            save_request(&opened.id, &opened.version, "dirty", false),
            Some(before.path),
            false
        )
        .err()
        .unwrap()
        .code,
        "workspaceRenameIncomplete"
    );
    assert_eq!(
        fs::read_to_string(folder.path().join("new")).unwrap(),
        "impostor"
    );
    assert!(!folder.path().join("old").exists());
}

#[test]
fn root_replaced_after_move_does_not_bind_or_save_into_an_impostor_root_and_save_as_recovers() {
    let folder = tempfile::tempdir().unwrap();
    let workspace = folder.path().join("workspace");
    fs::create_dir(&workspace).unwrap();
    fs::write(workspace.join("old"), "saved").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, &workspace);
    let id = node(&state, &root, "old");
    let files = FileSessions::default();
    let disk = DiskState::default();
    let opened = state.open_file(&files, &root.id, &id).unwrap();
    let owned = folder.path().to_owned();
    let result = with_hook(
        Stage::AfterMove,
        move |_| {
            fs::rename(owned.join("workspace"), owned.join("detached")).unwrap();
            fs::create_dir(owned.join("workspace")).unwrap();
            fs::write(owned.join("workspace/old"), "saved").unwrap();
            fs::write(owned.join("workspace/new"), "saved").unwrap();
        },
        || state.rename_node(&files, &disk, &root.id, &id, "new"),
    )
    .unwrap();
    assert!(!result.confirmed);
    assert_eq!(result.warning.unwrap().code, "workspaceRenameIncomplete");
    assert!(result.documents.is_empty());
    assert!(files.0.lock().unwrap()[&opened.id].path_uncertain);
    let snapshots = history(folder.path());
    assert_eq!(
        save_to_path(
            &files,
            &snapshots,
            save_request(&opened.id, &opened.version, "dirty", false),
            Some(workspace.join("old")),
            false
        )
        .err()
        .unwrap()
        .code,
        "workspaceRenameIncomplete"
    );
    assert_eq!(fs::read_to_string(workspace.join("old")).unwrap(), "saved");
    assert_eq!(fs::read_to_string(workspace.join("new")).unwrap(), "saved");
    assert_eq!(
        fs::read_to_string(folder.path().join("detached/new")).unwrap(),
        "saved"
    );
    let rescued = folder.path().join("rescued.txt");
    let saved = save_to_path(
        &files,
        &snapshots,
        save_request(&opened.id, &opened.version, "dirty", true),
        Some(rescued.clone()),
        true,
    )
    .unwrap()
    .unwrap();
    assert_eq!(saved.id, opened.id);
    assert!(!files.0.lock().unwrap()[&opened.id].path_uncertain);
    assert_eq!(fs::read_to_string(rescued).unwrap(), "dirty");
}

#[test]
fn ancestor_replaced_after_move_is_unconfirmed_even_when_old_directory_handle_has_the_file() {
    let folder = tempfile::tempdir().unwrap();
    fs::create_dir(folder.path().join("sub")).unwrap();
    fs::write(folder.path().join("sub/old"), "saved").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let sub = node(&state, &root, "sub");
    let id = state
        .list_directory(&root.id, &sub, 200, None)
        .unwrap()
        .entries[0]
        .id
        .clone();
    let files = FileSessions::default();
    let disk = DiskState::default();
    let opened = state.open_file(&files, &root.id, &id).unwrap();
    let owned = folder.path().to_owned();
    let result = with_hook(
        Stage::AfterMove,
        move |_| {
            fs::rename(owned.join("sub"), owned.join("detached")).unwrap();
            fs::create_dir(owned.join("sub")).unwrap();
            fs::write(owned.join("sub/old"), "saved").unwrap();
            fs::write(owned.join("sub/new"), "saved").unwrap();
        },
        || state.rename_node(&files, &disk, &root.id, &id, "new"),
    )
    .unwrap();
    assert!(!result.confirmed);
    assert!(result.documents.is_empty());
    assert!(files.0.lock().unwrap()[&opened.id].path_uncertain);
    assert!(folder.path().join("detached/new").exists());
    assert_eq!(
        fs::read_to_string(folder.path().join("sub/new")).unwrap(),
        "saved"
    );
}

#[test]
fn ordinary_save_captured_before_rename_follows_current_path_and_does_not_recreate_old_file() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("old"), "saved").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = node(&state, &root, "old");
    let files = FileSessions::default();
    let disk = DiskState::default();
    let opened = state.open_file(&files, &root.id, &id).unwrap();
    let captured_path = files.0.lock().unwrap()[&opened.id].path.clone();
    let captured = save_request(&opened.id, &opened.version, "edited after capture", false);
    state
        .rename_node(&files, &disk, &root.id, &id, "new")
        .unwrap();
    let saved = save_to_path(
        &files,
        &history(folder.path()),
        captured,
        Some(captured_path.clone()),
        false,
    )
    .unwrap()
    .unwrap();
    assert_eq!(saved.id, opened.id);
    assert!(saved.path.ends_with("/new"));
    assert!(!captured_path.exists());
    assert_eq!(
        fs::read_to_string(folder.path().join("new")).unwrap(),
        "edited after capture"
    );
}

#[test]
fn native_atomic_no_replace_rejects_collision_created_after_all_user_space_checks() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("old"), "original").unwrap();
    let (_, root, _) = super::paths::selected_root(folder.path()).unwrap();
    let node = super::paths::file_node(&root, Path::new("old")).unwrap();
    let (source, _) = super::rename_paths::source(&root, &node).unwrap();
    // This collision is created immediately before the actual syscall, without its precheck.
    fs::write(folder.path().join("new"), "other").unwrap();
    assert_eq!(
        rename_platform::exclusive(
            &root,
            &source,
            std::ffi::OsStr::new("old"),
            std::ffi::OsStr::new("new")
        )
        .unwrap_err()
        .kind(),
        std::io::ErrorKind::AlreadyExists
    );
    assert_eq!(
        fs::read_to_string(folder.path().join("new")).unwrap(),
        "other"
    );
    assert!(folder.path().join("old").exists());
}

#[test]
fn alias_fallback_second_step_collision_reports_actual_temporary_name_without_rollback() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("Mixed"), "original").unwrap();
    let (_, root, _) = super::paths::selected_root(folder.path()).unwrap();
    let node = super::paths::file_node(&root, Path::new("Mixed")).unwrap();
    let (source, _) = super::rename_paths::source(&root, &node).unwrap();
    // The alias-only two-step branch is relevant only to a case-insensitive volume.
    // On a sensitive filesystem its guard must reject the synthetic AlreadyExists instead.
    let alias = super::rename_paths::destination_alias(
        &root,
        std::ffi::OsStr::new("mixed"),
        super::paths::Identity::of(&source.metadata().unwrap()),
    )
    .unwrap();
    let owned = folder.path().to_owned();
    let mut calls = 0;
    let result = with_hook(
        Stage::BetweenCaseMoves,
        move |_| {
            fs::write(owned.join("mixed"), "other program").unwrap();
        },
        || {
            move_name_with(
                &root,
                &source,
                &node,
                std::ffi::OsStr::new("mixed"),
                alias,
                |parent, file, old, new| {
                    calls += 1;
                    if calls == 1 {
                        Err(std::io::Error::from(std::io::ErrorKind::AlreadyExists))
                    } else {
                        rename_platform::exclusive(parent, file, old, new)
                    }
                },
            )
        },
    );
    if alias {
        let (actual, warning) = result.unwrap();
        assert!(actual.to_string_lossy().starts_with(".notepad-rename-"));
        assert!(warning.is_some());
        assert_eq!(
            fs::read_to_string(folder.path().join(actual)).unwrap(),
            "original"
        );
        assert_eq!(
            fs::read_to_string(folder.path().join("mixed")).unwrap(),
            "other program"
        );
        assert!(!super::rename_paths::exact_name(&root, std::ffi::OsStr::new("Mixed")).unwrap());
    } else {
        assert_eq!(result.unwrap_err().code, "workspaceNameExists");
        assert!(folder.path().join("Mixed").exists());
    }
}

#[cfg(unix)]
#[test]
fn symlink_sources_targets_and_replaced_directory_links_are_rejected_without_following_them() {
    use std::os::unix::fs::symlink;
    let folder = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("old"), "original").unwrap();
    fs::write(outside.path().join("external"), "outside").unwrap();
    symlink(
        outside.path().join("external"),
        folder.path().join("target-link"),
    )
    .unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = node(&state, &root, "old");
    assert_eq!(
        state
            .rename_node(
                &FileSessions::default(),
                &DiskState::default(),
                &root.id,
                &id,
                "target-link"
            )
            .unwrap_err()
            .code,
        "workspaceNameExists"
    );
    fs::rename(folder.path().join("old"), folder.path().join("backup")).unwrap();
    symlink(outside.path().join("external"), folder.path().join("old")).unwrap();
    assert_eq!(
        state
            .rename_node(
                &FileSessions::default(),
                &DiskState::default(),
                &root.id,
                &id,
                "new"
            )
            .unwrap_err()
            .code,
        "workspaceLink"
    );
    assert_eq!(
        fs::read_to_string(outside.path().join("external")).unwrap(),
        "outside"
    );
    assert!(!folder.path().join("new").exists());
}

#[cfg(target_os = "linux")]
#[test]
fn non_utf8_native_source_and_sibling_paths_keep_distinct_ids_and_correct_bytes() {
    use std::os::unix::ffi::OsStringExt;
    let folder = tempfile::tempdir().unwrap();
    let a = std::ffi::OsString::from_vec(b"source\xff.txt".to_vec());
    let b = std::ffi::OsString::from_vec(b"source\xfe.txt".to_vec());
    fs::write(folder.path().join(&a), "first").unwrap();
    fs::write(folder.path().join(&b), "second").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let listed = super::tests::entries(&state, &root);
    assert_eq!(listed.len(), 2);
    assert_ne!(listed[0].id, listed[1].id);
    let files = FileSessions::default();
    let disk = DiskState::default();
    let one = state.open_file(&files, &root.id, &listed[0].id).unwrap();
    let two = state.open_file(&files, &root.id, &listed[1].id).unwrap();
    let before_one = files.0.lock().unwrap()[&one.id].clone();
    let before_two = files.0.lock().unwrap()[&two.id].clone();
    let result = state
        .rename_node(&files, &disk, &root.id, &listed[0].id, "new.txt")
        .unwrap();
    assert_eq!(result.documents.len(), 1);
    assert_eq!(result.documents[0].id, one.id);
    assert_eq!(
        fs::read_to_string(folder.path().join("new.txt")).unwrap(),
        before_one.saved_text.as_ref()
    );
    assert_eq!(files.0.lock().unwrap()[&two.id].path, before_two.path);
    assert_eq!(
        fs::read_to_string(&before_two.path).unwrap(),
        before_two.saved_text.as_ref()
    );
}
