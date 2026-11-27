use super::{session::WorkspaceInfo, WorkspaceSessions};
use crate::files::{FileSessions, MAX_OPEN_DOCUMENTS};
use std::{fs, path::Path, sync::Arc};

pub(super) fn select(state: &WorkspaceSessions, path: &Path) -> WorkspaceInfo {
    state.select(state.begin_pick().unwrap(), path).unwrap()
}

pub(super) fn entries(
    state: &WorkspaceSessions,
    root: &WorkspaceInfo,
) -> Vec<super::tree::WorkspaceEntry> {
    state
        .list_directory(&root.id, &root.root_id, 200, Some("zh-CN"))
        .unwrap()
        .entries
}

#[test]
fn empty_root_has_opaque_ids_and_no_recursive_loading() {
    let folder = tempfile::tempdir().unwrap();
    fs::create_dir_all(folder.path().join("deep/a/b")).unwrap();
    fs::write(folder.path().join("deep/a/b/hidden-child.txt"), "text").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    assert_ne!(root.id, root.root_id);
    assert!(uuid::Uuid::parse_str(&root.id).is_ok());
    assert!(uuid::Uuid::parse_str(&root.root_id).is_ok());
    let listed = entries(&state, &root);
    assert_eq!(listed.len(), 1);
    let deep = &listed[0];
    assert!(deep.is_directory);
    assert_eq!(
        state
            .list_directory(&root.id, "deep/a", 200, None)
            .unwrap_err()
            .code,
        "workspaceNode"
    );
    let child = state.list_directory(&root.id, &deep.id, 200, None).unwrap();
    assert_eq!(child.total, 1);
    assert_eq!(child.entries[0].name, "a");
    let empty = tempfile::tempdir().unwrap();
    let empty_root = select(&state, empty.path());
    let result = state
        .list_directory(&empty_root.id, &empty_root.root_id, 0, None)
        .unwrap();
    assert!(result.entries.is_empty());
    assert!(!result.has_more);
    assert_eq!(result.visible_count, 200);
    assert_eq!(result.total, 0);
}

#[test]
fn pagination_natural_sort_and_ids_are_stable_after_refresh() {
    let folder = tempfile::tempdir().unwrap();
    for index in 1..=401 {
        fs::write(folder.path().join(format!("file{index}.txt")), "").unwrap();
    }
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let first = state
        .list_directory(&root.id, &root.root_id, 200, Some("en-US"))
        .unwrap();
    assert_eq!(first.entries.len(), 200);
    assert_eq!(first.total, 401);
    assert!(first.has_more);
    assert_eq!(first.entries[1].name, "file2.txt");
    assert_eq!(first.entries[9].name, "file10.txt");
    let second = state
        .list_directory(&root.id, &root.root_id, 400, Some("en-US"))
        .unwrap();
    assert_eq!(second.entries.len(), 400);
    assert!(second.has_more);
    assert_eq!(second.entries[0].id, first.entries[0].id);
    let third = state
        .list_directory(&root.id, &root.root_id, 600, Some("en-US"))
        .unwrap();
    assert_eq!(third.entries.len(), 401);
    assert!(!third.has_more);
    assert_eq!(third.entries[400].name, "file401.txt");
    assert_eq!(third.visible_count, 600);
}

#[test]
fn directories_first_hidden_rules_and_directory_only_exclusions_match_main() {
    let folder = tempfile::tempdir().unwrap();
    for name in [
        "node_modules",
        "dist",
        "DerivedData",
        "__pycache__",
        "Pods",
        ".git",
        ".vscode",
        "a10",
        "a2",
        ".env",
    ] {
        fs::create_dir(folder.path().join(name)).unwrap();
    }
    for name in [
        "build",
        "node_modules.txt",
        ".hidden",
        ".env.local",
        "file10",
        "file2",
    ] {
        fs::write(folder.path().join(name), "").unwrap();
    }
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let names: Vec<_> = entries(&state, &root)
        .iter()
        .map(|entry| entry.name.clone())
        .collect();
    assert_eq!(
        names,
        [
            ".env",
            "a2",
            "a10",
            "build",
            "file2",
            "file10",
            "node_modules.txt"
        ]
    );
}

#[test]
fn locale_controls_chinese_and_swedish_order_with_case_and_numeric_rules() {
    use super::sorting::{collator, compare_names};
    use std::cmp::Ordering;
    let zh = collator(Some("zh-CN")).unwrap();
    assert_eq!(compare_names(&zh, "阿2", "阿10"), Ordering::Less);
    assert_eq!(compare_names(&zh, "阿", "中"), Ordering::Less);
    // '八' has a greater scalar value than '中', but pinyin sorts it first.
    assert_eq!(compare_names(&zh, "八", "中"), Ordering::Less);
    let sv = collator(Some("sv-SE")).unwrap();
    assert_eq!(compare_names(&sv, "z", "ä"), Ordering::Less);
    let en = collator(Some("en-US")).unwrap();
    assert_eq!(compare_names(&en, "ä", "z"), Ordering::Less);
    assert_eq!(en.compare("FILE2", "file2"), Ordering::Equal);
    assert!(collator(None).is_ok());
    assert_eq!(
        collator(Some("not a locale!")).err().unwrap().code,
        "workspaceLocale"
    );
}

#[test]
fn cancelled_or_invalid_selection_preserves_old_root_and_late_selection_is_rejected() {
    let folder = tempfile::tempdir().unwrap();
    let other = tempfile::tempdir().unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let _cancelled_picker = state.begin_pick().unwrap();
    assert!(entries(&state, &root).is_empty());
    let revision = state.begin_pick().unwrap();
    assert!(state
        .select(revision, &folder.path().join("missing"))
        .is_err());
    assert!(entries(&state, &root).is_empty());
    let stale = state.begin_pick().unwrap();
    let latest = state.begin_pick().unwrap();
    let next = state.select(latest, other.path()).unwrap();
    assert_eq!(
        state.select(stale, folder.path()).unwrap_err().code,
        "workspaceChanged"
    );
    assert_eq!(state.close(&root.id).unwrap_err().code, "workspaceChanged");
    assert!(entries(&state, &next).is_empty());
    state.close(&next.id).unwrap();
    assert_eq!(
        state
            .list_directory(&next.id, &next.root_id, 200, None)
            .unwrap_err()
            .code,
        "workspaceMissing"
    );
}

#[test]
fn opened_files_keep_stable_ids_saved_baseline_and_survive_workspace_close() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("无扩展名");
    fs::write(&path, b"\xef\xbb\xbfold\r\nline\rmixed\n").unwrap();
    let state = WorkspaceSessions::default();
    let documents = FileSessions::default();
    let root = select(&state, folder.path());
    let node = entries(&state, &root).remove(0);
    let first = state.open_file(&documents, &root.id, &node.id).unwrap();
    assert_eq!(first.text, "old\r\nline\rmixed\n");
    assert_eq!(first.encoding, "utf-8");
    assert!(first.bom);
    let baseline = documents.0.lock().unwrap()[&first.id].saved_text.clone();
    fs::write(&path, "new disk\n").unwrap();
    let duplicate = state.open_file(&documents, &root.id, &node.id).unwrap();
    assert_eq!(duplicate.id, first.id);
    assert_eq!(duplicate.version, first.version);
    assert_eq!(duplicate.encoding, first.encoding);
    assert!(duplicate.bom);
    assert_eq!(duplicate.text, "new disk\n");
    assert!(Arc::ptr_eq(
        &baseline,
        &documents.0.lock().unwrap()[&first.id].saved_text
    ));
    state.close(&root.id).unwrap();
    assert_eq!(documents.0.lock().unwrap().len(), 1);
    assert_eq!(fs::read_to_string(&path).unwrap(), "new disk\n");
}

#[test]
fn file_open_reuses_encoding_empty_text_and_read_only_files_without_writing() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("empty"), "").unwrap();
    fs::write(folder.path().join("utf16"), [0xff, 0xfe, 0x2d, 0x4e]).unwrap();
    let read_only = folder.path().join("read-only");
    fs::write(&read_only, "正文").unwrap();
    let original_permissions = fs::metadata(&read_only).unwrap().permissions();
    let mut permissions = original_permissions.clone();
    permissions.set_readonly(true);
    fs::set_permissions(&read_only, permissions).unwrap();
    let state = WorkspaceSessions::default();
    let documents = FileSessions::default();
    let root = select(&state, folder.path());
    for node in entries(&state, &root) {
        let file = state.open_file(&documents, &root.id, &node.id).unwrap();
        match node.name.as_str() {
            "empty" => assert_eq!(file.text, ""),
            "utf16" => {
                assert_eq!(file.text, "中");
                assert_eq!(file.encoding, "utf-16le");
                assert!(file.bom);
            }
            "read-only" => assert_eq!(file.text, "正文"),
            _ => unreachable!(),
        }
    }
    assert_eq!(fs::read_to_string(&read_only).unwrap(), "正文");
    fs::set_permissions(&read_only, original_permissions).unwrap();
}

#[test]
fn binary_oversize_invalid_encoding_and_tab_limit_do_not_register_files() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("binary"), b"a\x00b").unwrap();
    fs::write(folder.path().join("invalid"), [0xff, 0xfe, 0x00]).unwrap();
    let large = fs::File::create(folder.path().join("large")).unwrap();
    large.set_len(crate::files::stream::MAX_BYTES + 1).unwrap();
    let state = WorkspaceSessions::default();
    let documents = FileSessions::default();
    let root = select(&state, folder.path());
    for node in entries(&state, &root) {
        let error = state
            .open_file(&documents, &root.id, &node.id)
            .err()
            .unwrap();
        assert_eq!(
            error.code,
            match node.name.as_str() {
                "binary" => "binary",
                "invalid" => "encoding",
                "large" => "documentTooLarge",
                _ => unreachable!(),
            }
        );
    }
    assert!(documents.0.lock().unwrap().is_empty());
    for index in 0..=MAX_OPEN_DOCUMENTS {
        fs::write(folder.path().join(format!("text{index}")), "text").unwrap();
    }
    let text_nodes: Vec<_> = entries(&state, &root)
        .into_iter()
        .filter(|node| node.name.starts_with("text"))
        .collect();
    for node in &text_nodes[..MAX_OPEN_DOCUMENTS] {
        state.open_file(&documents, &root.id, &node.id).unwrap();
    }
    // Opening reads a pending replacement before the UI decides which clean
    // tab to close. Existing native records must not be evicted by this read.
    let pending = state
        .open_file(&documents, &root.id, &text_nodes[MAX_OPEN_DOCUMENTS].id)
        .unwrap();
    let again = state
        .open_file(&documents, &root.id, &text_nodes[0].id)
        .unwrap();
    assert!(documents.0.lock().unwrap().contains_key(&again.id));
    assert_eq!(documents.0.lock().unwrap().len(), MAX_OPEN_DOCUMENTS + 1);
    super::super::files::commands::release(
        &documents,
        &super::super::files::disk_state::DiskState::default(),
        &pending.id,
        false,
    )
    .unwrap();
    assert_eq!(documents.0.lock().unwrap().len(), MAX_OPEN_DOCUMENTS);
}

#[test]
fn invalid_identity_type_and_paging_requests_never_read_a_supplied_path() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("file"), "text").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let node = entries(&state, &root).remove(0);
    assert_eq!(
        state
            .list_directory(&root.id, &node.id, 200, None)
            .unwrap_err()
            .code,
        "workspaceNode"
    );
    assert_eq!(
        state
            .open_file(&FileSessions::default(), &root.id, &root.root_id)
            .err()
            .unwrap()
            .code,
        "workspaceNode"
    );
    assert_eq!(
        state
            .open_file(&FileSessions::default(), &root.id, node.path.as_str())
            .err()
            .unwrap()
            .code,
        "workspaceNode"
    );
    assert_eq!(
        state
            .list_directory(&root.id, &root.root_id, usize::MAX, None)
            .unwrap_err()
            .code,
        "workspacePage"
    );
}
