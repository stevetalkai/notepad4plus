use super::{
    annotation_tests::Fixture,
    index_models::{RequestedCount, RevealRequest, INDEX_LIMIT},
    index_tests::{attach, change, request},
    tests::select,
};
use notify::{event::CreateKind, EventKind};
use std::{
    fs,
    sync::{atomic::Ordering, Arc},
    time::{Duration, Instant},
};

fn reveal(fixture: &Fixture) -> RevealRequest {
    RevealRequest {
        workspace_id: fixture.root.id.clone(),
        document_id: fixture.document.id.clone(),
        locale: Some("en-US".into()),
        requested_counts: vec![],
    }
}

pub(super) fn wait_ready(controller: &super::index_controller::IndexController) {
    let deadline = Instant::now() + Duration::from_secs(8);
    while controller.snapshot().unwrap().is_scanning {
        assert!(
            Instant::now() < deadline,
            "native temporary-directory scan did not finish"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn unexpanded_index_file_opens_with_existing_codec_and_preserves_registered_saved_baseline() {
    let fixture = Fixture::new();
    fs::create_dir_all(fixture.root_path.join("deep/a")).unwrap();
    let path = fixture.root_path.join("deep/a/utf16.txt");
    fs::write(&path, [0xff, 0xfe, b'h', 0, b'i', 0]).unwrap();
    let (_, _, _) = attach(&fixture, INDEX_LIMIT);
    let entry = fixture
        .state
        .find_files(request(&fixture, "utf16.txt"))
        .unwrap()
        .entries
        .remove(0);
    assert_eq!(
        fixture
            .state
            .open_file(&fixture.documents, &fixture.root.id, &entry.id)
            .err()
            .unwrap()
            .code,
        "workspaceNode"
    );
    let opened = fixture
        .state
        .open_index_file(&fixture.documents, &fixture.root.id, &entry.id)
        .unwrap();
    assert_eq!(opened.text, "hi");
    assert_eq!(opened.encoding, "utf-16le");
    let before = fixture.documents.0.lock().unwrap()[&opened.id]
        .saved_text
        .clone();
    fs::write(path, "new external text").unwrap();
    let reopened = fixture
        .state
        .open_index_file(&fixture.documents, &fixture.root.id, &entry.id)
        .unwrap();
    assert_eq!(reopened.id, opened.id);
    assert_eq!(reopened.text, "new external text");
    assert!(Arc::ptr_eq(
        &before,
        &fixture.documents.0.lock().unwrap()[&opened.id].saved_text
    ));
}

#[test]
fn index_open_reuses_size_and_binary_rejections_without_registering_documents() {
    let fixture = Fixture::new();
    fs::write(
        fixture.root_path.join("binary.bin"),
        [0, 0, 0, 0, 0, 0, 0, 0],
    )
    .unwrap();
    fs::File::create(fixture.root_path.join("large.txt"))
        .unwrap()
        .set_len(crate::files::stream::MAX_BYTES + 1)
        .unwrap();
    attach(&fixture, INDEX_LIMIT);
    for (query, code) in [("binary.bin", "binary"), ("large.txt", "documentTooLarge")] {
        let entry = fixture
            .state
            .find_files(request(&fixture, query))
            .unwrap()
            .entries
            .remove(0);
        assert_eq!(
            fixture
                .state
                .open_index_file(&fixture.documents, &fixture.root.id, &entry.id)
                .err()
                .unwrap()
                .code,
            code
        );
    }
    assert_eq!(fixture.documents.0.lock().unwrap().len(), 1);
}

#[test]
fn index_open_requires_opaque_id_and_current_root() {
    let fixture = Fixture::new();
    let (index, _, _) = attach(&fixture, INDEX_LIMIT);
    let entry = fixture
        .state
        .find_files(request(&fixture, "file.txt"))
        .unwrap()
        .entries
        .remove(0);
    assert_eq!(
        fixture
            .state
            .open_index_file(&fixture.documents, &fixture.root.id, &entry.path)
            .err()
            .unwrap()
            .code,
        "workspaceFileMissing"
    );
    let other = fixture.base.join("other");
    fs::create_dir(&other).unwrap();
    select(&fixture.state, &other);
    assert!(index.stop.load(Ordering::Acquire));
    assert_eq!(
        fixture
            .state
            .open_index_file(&fixture.documents, &fixture.root.id, &entry.id)
            .err()
            .unwrap()
            .code,
        "workspaceChanged"
    );
    assert!(fixture
        .documents
        .0
        .lock()
        .unwrap()
        .contains_key(&fixture.document.id));
}

#[test]
fn late_index_open_after_close_or_file_replacement_cannot_register_captured_bytes() {
    for close in [false, true] {
        let fixture = Fixture::new();
        let path = fixture.root_path.join("new.txt");
        fs::write(&path, "old").unwrap();
        attach(&fixture, INDEX_LIMIT);
        let entry = fixture
            .state
            .find_files(request(&fixture, "new.txt"))
            .unwrap()
            .entries
            .remove(0);
        let error = fixture
            .state
            .open_index_before_register(&fixture.documents, &fixture.root.id, &entry.id, || {
                if close {
                    fixture.state.close(&fixture.root.id).unwrap();
                } else {
                    fs::rename(&path, fixture.root_path.join("moved.txt")).unwrap();
                    fs::write(&path, "replacement").unwrap();
                }
            })
            .err()
            .unwrap();
        assert_eq!(
            error.code,
            if close {
                "workspaceMissing"
            } else {
                "workspaceChanged"
            }
        );
        assert_eq!(fixture.documents.0.lock().unwrap().len(), 1);
    }
}

#[test]
fn reveal_expands_to_tree_item_300_and_preserves_already_loaded_more_pages() {
    let fixture = Fixture::new();
    for index in 1..=601 {
        fs::write(fixture.root_path.join(format!("file{index}.txt")), "").unwrap();
    }
    fixture.save_as(&fixture.root_path.join("file300.txt"));
    attach(&fixture, 2); // Revealing a registered document is independent of the index cap.
    let first = fixture
        .state
        .reveal_document(&fixture.documents, reveal(&fixture))
        .unwrap();
    assert_eq!(first.directories.len(), 1);
    assert_eq!(first.directories[0].visible_count, 400);
    assert_eq!(
        first.directories[0]
            .entries
            .iter()
            .find(|entry| entry.id == first.node_id)
            .unwrap()
            .name,
        "file300.txt"
    );
    let mut request = reveal(&fixture);
    request.requested_counts = vec![
        RequestedCount {
            directory_id: fixture.root.root_id.clone(),
            visible_count: 600,
        },
        RequestedCount {
            directory_id: "not-registered".into(),
            visible_count: usize::MAX,
        },
    ];
    let second = fixture
        .state
        .reveal_document(&fixture.documents, request)
        .unwrap();
    assert_eq!(second.directories[0].visible_count, 600);
    assert_eq!(second.node_id, first.node_id);
}

#[test]
fn reveal_registers_unexpanded_ancestors_and_returns_existing_directory_page_shape() {
    let fixture = Fixture::new();
    fs::create_dir_all(fixture.root_path.join("a/b/c")).unwrap();
    fixture.save_as(&fixture.root_path.join("a/b/c/new.txt"));
    let result = fixture
        .state
        .reveal_document(&fixture.documents, reveal(&fixture))
        .unwrap();
    assert_eq!(result.ancestor_directory_ids.len(), 3);
    assert_eq!(result.directories.len(), 4);
    for (position, directory) in result.directories.iter().enumerate() {
        assert_eq!(
            directory.directory_id,
            if position == 0 {
                &fixture.root.root_id
            } else {
                &result.ancestor_directory_ids[position - 1]
            }
            .to_owned()
        );
        assert_eq!(directory.visible_count, 200);
    }
    assert_eq!(result.directories[3].entries[0].id, result.node_id);
    let opened = fixture
        .state
        .open_file(&fixture.documents, &fixture.root.id, &result.node_id)
        .unwrap();
    assert_eq!(opened.id, fixture.document.id);
}

#[test]
fn reveal_uses_current_native_document_path_after_save_as_and_rejects_outside_or_closed_document() {
    let fixture = Fixture::new();
    fixture.save_as(&fixture.root_path.join("renamed.txt"));
    let result = fixture
        .state
        .reveal_document(&fixture.documents, reveal(&fixture))
        .unwrap();
    assert_eq!(
        result.directories[0]
            .entries
            .iter()
            .find(|entry| entry.id == result.node_id)
            .unwrap()
            .name,
        "renamed.txt"
    );
    fixture.save_as(&fixture.base.join("outside.txt"));
    assert_eq!(
        fixture
            .state
            .reveal_document(&fixture.documents, reveal(&fixture))
            .err()
            .unwrap()
            .code,
        "workspaceOutside"
    );
    fixture
        .documents
        .0
        .lock()
        .unwrap()
        .remove(&fixture.document.id);
    assert_eq!(
        fixture
            .state
            .reveal_document(&fixture.documents, reveal(&fixture))
            .err()
            .unwrap()
            .code,
        "notFound"
    );
}

#[cfg(unix)]
#[test]
fn index_open_and_reveal_recheck_links_and_fifo_without_reading_outside_root() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new();
    attach(&fixture, INDEX_LIMIT);
    let entry = fixture
        .state
        .find_files(request(&fixture, "file.txt"))
        .unwrap()
        .entries
        .remove(0);
    let original = fixture.root_path.join("file.txt");
    fs::rename(&original, fixture.base.join("original.txt")).unwrap();
    let outside = fixture.base.join("outside.txt");
    fs::write(&outside, "private").unwrap();
    symlink(&outside, &original).unwrap();
    assert_eq!(
        fixture
            .state
            .open_index_file(&fixture.documents, &fixture.root.id, &entry.id)
            .err()
            .unwrap()
            .code,
        "workspaceLink"
    );
    assert_eq!(
        fixture
            .state
            .reveal_document(&fixture.documents, reveal(&fixture))
            .err()
            .unwrap()
            .code,
        "workspaceLink"
    );
    fs::remove_file(&original).unwrap();
    let fifo = std::ffi::CString::new(original.to_str().unwrap()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
    assert_eq!(
        fixture
            .state
            .open_index_file(&fixture.documents, &fixture.root.id, &entry.id)
            .err()
            .unwrap()
            .code,
        "notFile"
    );
}

#[test]
fn failed_worker_restart_preserves_same_root_revision_and_file_ids() {
    let fixture = Fixture::new();
    let (old, worker, _) = attach(&fixture, INDEX_LIMIT);
    for index in 0..5 {
        let name = format!("new{index}.txt");
        fs::write(fixture.root_path.join(&name), "").unwrap();
        worker.apply(change(
            &fixture,
            EventKind::Create(CreateKind::File),
            &[&name],
        ));
    }
    let before = old.find(&request(&fixture, "")).unwrap();
    assert!(before.revision > 1);
    let restarting = fixture
        .state
        .read_index(&fixture.root.id, true, Arc::new(|_| {}))
        .unwrap();
    assert!(restarting.revision >= before.revision);
    let current = fixture
        .state
        .lock()
        .unwrap()
        .workspace
        .as_ref()
        .unwrap()
        .index
        .as_ref()
        .unwrap()
        .clone();
    assert!(!Arc::ptr_eq(&old, &current));
    assert!(old.stop.load(Ordering::Acquire));
    wait_ready(&current);
    let after = current.find(&request(&fixture, "")).unwrap();
    assert_eq!(after.revision, before.revision);
    assert_eq!(
        after
            .entries
            .iter()
            .map(|entry| &entry.id)
            .collect::<Vec<_>>(),
        before
            .entries
            .iter()
            .map(|entry| &entry.id)
            .collect::<Vec<_>>()
    );
    fixture.state.close(&fixture.root.id).unwrap();
    assert!(current.stop.load(Ordering::Acquire));
}

#[test]
fn public_requests_reject_web_paths_and_responses_use_camel_case() {
    use super::index_models::{FindRequest, OpenIndexRequest, ReadIndexRequest};
    use serde_json::json;
    assert!(serde_json::from_value::<ReadIndexRequest>(
        json!({"workspaceId":"id","path":"/arbitrary"})
    )
    .is_err());
    assert!(serde_json::from_value::<OpenIndexRequest>(
        json!({"workspaceId":"id","fileId":"id","path":"/arbitrary"})
    )
    .is_err());
    assert!(serde_json::from_value::<FindRequest>(
        json!({"workspaceId":"id","query":"","rootPath":"/arbitrary"})
    )
    .is_err());
    let fixture = Fixture::new();
    let (index, _, _) = attach(&fixture, INDEX_LIMIT);
    let snapshot = serde_json::to_value(index.snapshot().unwrap()).unwrap();
    for key in [
        "workspaceId",
        "indexedCount",
        "isScanning",
        "isTruncated",
        "treeChanged",
    ] {
        assert!(snapshot.get(key).is_some());
    }
    assert_eq!(snapshot["limit"], 50_000);
}

#[cfg(target_os = "linux")]
#[test]
fn linux_non_utf8_files_with_identical_display_paths_open_by_distinct_native_ids() {
    use std::{ffi::OsString, os::unix::ffi::OsStringExt};
    let fixture = Fixture::new();
    for (name, text) in [
        (b"file\xff.txt".to_vec(), "first"),
        (b"file\xfe.txt".to_vec(), "second"),
    ] {
        fs::write(fixture.root_path.join(OsString::from_vec(name)), text).unwrap();
    }
    attach(&fixture, INDEX_LIMIT);
    let found = fixture
        .state
        .find_files(request(&fixture, "\u{fffd}"))
        .unwrap();
    assert_eq!(found.total, 2);
    let mut texts: Vec<_> = found
        .entries
        .iter()
        .map(|entry| {
            fixture
                .state
                .open_index_file(&fixture.documents, &fixture.root.id, &entry.id)
                .unwrap()
                .text
        })
        .collect();
    texts.sort();
    assert_eq!(texts, ["first", "second"]);
}
