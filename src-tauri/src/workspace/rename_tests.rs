use super::{
    tests::{entries, select},
    WorkspaceSessions,
};
use crate::files::{
    commands::SaveRequest,
    disk_state::DiskState,
    snapshots::{FileSnapshots, SnapshotStore},
    FileSessions,
};
use std::{
    fs,
    path::Path,
    sync::{Arc, Mutex},
};

pub(super) fn node(
    state: &WorkspaceSessions,
    root: &super::session::WorkspaceInfo,
    name: &str,
) -> String {
    entries(state, root)
        .into_iter()
        .find(|e| e.name == name)
        .unwrap()
        .id
}

pub(super) fn save_request(id: &str, version: &str, text: &str, save_as: bool) -> SaveRequest {
    serde_json::from_value(serde_json::json!({
        "id":id,"text":text,"name":"file.txt","saveAs":save_as,"encoding":"utf-8","version":version
    }))
    .unwrap()
}

pub(super) fn history(folder: &Path) -> FileSnapshots {
    FileSnapshots(Mutex::new(SnapshotStore::load(
        folder.join("snapshots"),
        folder.join("prefs.json"),
    )))
}

#[test]
fn file_rename_preserves_registered_id_saved_text_arc_encoding_bom_version_and_node_id() {
    let folder = tempfile::tempdir().unwrap();
    let bytes = b"\xff\xfeA\0\r\0\n\0";
    fs::write(folder.path().join("old.txt"), bytes).unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = node(&state, &root, "old.txt");
    let files = FileSessions::default();
    let disk = DiskState::default();
    let opened = state.open_file(&files, &root.id, &id).unwrap();
    let before = files.0.lock().unwrap()[&opened.id].clone();
    let result = state
        .rename_node(&files, &disk, &root.id, &id, " new.txt \n")
        .unwrap();
    assert!(result.confirmed);
    assert!(!result.unchanged);
    assert!(result.warning.is_none());
    assert_eq!(result.entry.id, id);
    assert_eq!(result.entry.name, "new.txt");
    assert_eq!(result.parent_id, root.root_id);
    assert_eq!(result.documents.len(), 1);
    assert_eq!(result.documents[0].id, opened.id);
    assert_eq!(result.documents[0].old_path, before.path.to_string_lossy());
    assert_eq!(result.documents[0].version, before.version);
    let records = files.0.lock().unwrap();
    let after = &records[&opened.id];
    assert!(Arc::ptr_eq(&before.saved_text, &after.saved_text));
    assert_eq!(after.version, before.version);
    assert_eq!(after.encoding, before.encoding);
    assert_eq!(after.bom, before.bom);
    assert!(!after.path_uncertain);
    assert_eq!(after.path, before.path.with_file_name("new.txt"));
    assert_eq!(fs::read(&after.path).unwrap(), bytes);
    assert!(!before.path.exists());
    drop(records);
    // Use the newly remapped registered node before any tree refresh can mask its path.
    let reopened = state.open_file(&files, &root.id, &id).unwrap();
    assert_eq!(reopened.id, opened.id);
    assert_eq!(reopened.text, opened.text);
    assert_eq!(node(&state, &root, "new.txt"), id);
    let value = serde_json::to_value(result).unwrap();
    assert!(value.get("affectedDocumentIds").is_some());
    assert!(value["documents"][0].get("text").is_none());
}

#[test]
fn directory_rename_updates_all_registered_descendants_and_open_docs_without_prefix_confusion() {
    let folder = tempfile::tempdir().unwrap();
    for directory in ["old/sub", "old-other"] {
        fs::create_dir_all(folder.path().join(directory)).unwrap();
    }
    for path in ["old/a.txt", "old/sub/b.txt", "old-other/keep.txt"] {
        fs::write(folder.path().join(path), path).unwrap();
    }
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = node(&state, &root, "old");
    let other = node(&state, &root, "old-other");
    let old = state
        .list_directory(&root.id, &id, 400, None)
        .unwrap()
        .entries;
    let a = old.iter().find(|e| e.name == "a.txt").unwrap().id.clone();
    let sub = old.iter().find(|e| e.name == "sub").unwrap().id.clone();
    let b = state
        .list_directory(&root.id, &sub, 200, None)
        .unwrap()
        .entries[0]
        .id
        .clone();
    let keep = state
        .list_directory(&root.id, &other, 200, None)
        .unwrap()
        .entries[0]
        .id
        .clone();
    let files = FileSessions::default();
    let disk = DiskState::default();
    let opened_a = state.open_file(&files, &root.id, &a).unwrap();
    let opened_b = state.open_file(&files, &root.id, &b).unwrap();
    let opened_keep = state.open_file(&files, &root.id, &keep).unwrap();
    let stale_child = state.context(&root.id, &a, false).unwrap();
    let stale_dir = state.context(&root.id, &id, true).unwrap();
    let stale_parent = state.context(&root.id, &root.root_id, true).unwrap();
    let result = state
        .rename_node(&files, &disk, &root.id, &id, "new")
        .unwrap();
    assert!(result.confirmed);
    assert_eq!(result.entry.id, id);
    assert!(result.entry.is_directory);
    assert_eq!(result.nodes.len(), 4);
    assert_eq!(result.documents.len(), 2);
    let ids: std::collections::HashSet<_> = result.nodes.iter().map(|e| e.id.as_str()).collect();
    for expected in [&id, &a, &sub, &b] {
        assert!(ids.contains(expected.as_str()));
    }
    let records = files.0.lock().unwrap();
    assert!(records[&opened_a.id].path.ends_with("new/a.txt"));
    assert!(records[&opened_b.id].path.ends_with("new/sub/b.txt"));
    assert_eq!(
        records[&opened_keep.id].path.to_string_lossy(),
        opened_keep.path
    );
    assert_eq!(records[&opened_a.id].saved_text.as_ref(), "old/a.txt");
    drop(records);
    for context in [stale_child, stale_dir, stale_parent] {
        assert!(WorkspaceSessions::current(&mut state.lock().unwrap(), &context).is_err());
    }
    assert_eq!(node(&state, &root, "new"), id);
    assert_eq!(
        state
            .list_directory(&root.id, &sub, 200, None)
            .unwrap()
            .entries[0]
            .id,
        b
    );
}

#[test]
fn same_name_returns_confirmed_unchanged_and_invalid_names_leave_disk_and_records_untouched() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("old"), "saved").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = node(&state, &root, "old");
    let files = FileSessions::default();
    let disk = DiskState::default();
    let result = state
        .rename_node(&files, &disk, &root.id, &id, " old\n")
        .unwrap();
    assert!(result.unchanged && result.confirmed);
    assert!(result.documents.is_empty());
    for name in ["", "..", "a/b", "a\\b", "NUL.txt", "bad."] {
        assert_eq!(
            state
                .rename_node(&files, &disk, &root.id, &id, name)
                .unwrap_err()
                .code,
            "workspaceNameInvalid"
        );
    }
    assert_eq!(
        fs::read_to_string(folder.path().join("old")).unwrap(),
        "saved"
    );
    assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
}

#[test]
fn root_unknown_node_and_old_root_aba_are_rejected_without_touching_files() {
    let folder = tempfile::tempdir().unwrap();
    let next = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("old"), "saved").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = node(&state, &root, "old");
    let files = FileSessions::default();
    let disk = DiskState::default();
    for invalid in [&root.root_id, "old", "unknown"] {
        assert_eq!(
            state
                .rename_node(&files, &disk, &root.id, invalid, "new")
                .unwrap_err()
                .code,
            "workspaceNode"
        );
    }
    select(&state, next.path());
    let returned = select(&state, folder.path());
    assert_ne!(returned.id, root.id);
    assert_eq!(
        state
            .rename_node(&files, &disk, &root.id, &id, "new")
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
    assert!(folder.path().join("old").exists());
    assert!(!folder.path().join("new").exists());
}

#[test]
fn file_and_directory_target_collisions_never_overwrite_or_move_source() {
    for directory in [false, true] {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("old"), "original").unwrap();
        if directory {
            fs::create_dir(folder.path().join("new")).unwrap();
        } else {
            fs::write(folder.path().join("new"), "keep").unwrap();
        }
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
                    "new"
                )
                .unwrap_err()
                .code,
            "workspaceNameExists"
        );
        assert_eq!(
            fs::read_to_string(folder.path().join("old")).unwrap(),
            "original"
        );
        if !directory {
            assert_eq!(
                fs::read_to_string(folder.path().join("new")).unwrap(),
                "keep"
            );
        }
    }
}

#[test]
fn distinct_hard_link_to_source_is_a_collision_not_a_case_alias() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("old"), "original").unwrap();
    fs::hard_link(folder.path().join("old"), folder.path().join("new")).unwrap();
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
                "new"
            )
            .unwrap_err()
            .code,
        "workspaceNameExists"
    );
    assert!(folder.path().join("old").exists());
    assert!(folder.path().join("new").exists());
}

#[test]
fn case_only_file_and_directory_renames_keep_ids_and_actual_new_spelling() {
    for directory in [false, true] {
        let folder = tempfile::tempdir().unwrap();
        if directory {
            fs::create_dir(folder.path().join("Mixed")).unwrap();
            fs::write(folder.path().join("Mixed/inside"), "keep").unwrap();
        } else {
            fs::write(folder.path().join("Mixed"), "keep").unwrap();
        }
        let state = WorkspaceSessions::default();
        let root = select(&state, folder.path());
        let id = node(&state, &root, "Mixed");
        let result = state
            .rename_node(
                &FileSessions::default(),
                &DiskState::default(),
                &root.id,
                &id,
                "mixed",
            )
            .unwrap();
        assert!(result.confirmed);
        assert!(result.warning.is_none());
        assert_eq!(result.entry.id, id);
        assert_eq!(
            fs::read_dir(folder.path())
                .unwrap()
                .next()
                .unwrap()
                .unwrap()
                .file_name(),
            "mixed"
        );
        assert_eq!(node(&state, &root, "mixed"), id);
    }
}
