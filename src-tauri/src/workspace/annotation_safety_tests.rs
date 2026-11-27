use super::{
    annotation_tests::{raw, Fixture},
    tests::select,
};
use crate::files::MAX_FILE_BYTES;
use serde_json::json;
use std::{fs, path::Path};

fn store_bookmark(fixture: &mut Fixture, path: &Path) -> String {
    fs::write(fixture.data.join("workspace_bookmarks.json"), serde_json::to_vec(&json!({"workspaceBookmarks":{fixture.root_path.to_str().unwrap():{path.to_str().unwrap():[{"line":9,"previewText":" stored "}]}}})).unwrap()).unwrap();
    fixture.reload();
    fixture
        .read()
        .files
        .iter()
        .find(|file| file.path == path.to_string_lossy())
        .unwrap()
        .record_id
        .clone()
}

#[test]
fn unopened_nested_annotation_opens_without_loading_any_tree_page_and_preserves_baseline() {
    let mut fixture = Fixture::new();
    fs::create_dir_all(fixture.root_path.join("deep/a")).unwrap();
    let path = fixture.root_path.join("deep/a/file999.txt");
    fs::write(&path, b"\xef\xbb\xbforiginal\r\nmixed\rline\n").unwrap();
    for index in 0..250 {
        fs::write(fixture.root_path.join(format!("file{index}.txt")), "").unwrap();
    }
    let id = store_bookmark(&mut fixture, &path);
    let snapshot = fixture.read();
    let item = snapshot
        .files
        .iter()
        .find(|file| file.record_id == id)
        .unwrap();
    assert!(item.document_id.is_none());
    assert!(item.version.is_none());
    let file = fixture
        .state
        .open_annotation(&fixture.documents, &fixture.root.id, &id)
        .unwrap();
    assert_eq!(file.text, "original\r\nmixed\rline\n");
    assert!(file.bom);
    let before = fixture.documents.0.lock().unwrap()[&file.id]
        .saved_text
        .clone();
    fs::write(&path, "changed disk").unwrap();
    let opened_again = fixture
        .state
        .open_annotation(&fixture.documents, &fixture.root.id, &id)
        .unwrap();
    assert_eq!(opened_again.id, file.id);
    assert_eq!(opened_again.version, file.version);
    assert_eq!(opened_again.text, "changed disk");
    assert!(std::sync::Arc::ptr_eq(
        &before,
        &fixture.documents.0.lock().unwrap()[&file.id].saved_text
    ));
    assert_eq!(
        fixture
            .read()
            .files
            .iter()
            .find(|item| item.record_id == id)
            .unwrap()
            .document_id
            .as_deref(),
        Some(file.id.as_str())
    );
}

#[test]
fn old_root_and_unknown_or_path_record_ids_cannot_open_files() {
    let fixture = Fixture::new();
    let id = fixture.read().files[0].record_id.clone();
    for invalid in ["unknown", fixture.document.path.as_str()] {
        assert_eq!(
            fixture
                .state
                .open_annotation(&fixture.documents, &fixture.root.id, invalid)
                .err()
                .unwrap()
                .code,
            "workspaceAnnotationMissing"
        );
    }
    let newer = select(&fixture.state, &fixture.root_path);
    assert_eq!(
        fixture
            .state
            .open_annotation(&fixture.documents, &fixture.root.id, &id)
            .err()
            .unwrap()
            .code,
        "workspaceChanged"
    );
    assert_eq!(
        fixture
            .state
            .open_annotation(&fixture.documents, &newer.id, &id)
            .err()
            .unwrap()
            .code,
        "workspaceAnnotationMissing"
    );
    assert_eq!(fixture.documents.0.lock().unwrap().len(), 1);
}

#[test]
fn outside_paths_in_loaded_main_data_are_preserved_but_never_grant_access() {
    let mut fixture = Fixture::new();
    let outside = fixture.base.join("root-other/file.txt");
    fs::create_dir(outside.parent().unwrap()).unwrap();
    fs::write(&outside, "outside").unwrap();
    let books = fixture.data.join("workspace_bookmarks.json");
    fs::write(&books, serde_json::to_vec(&json!({"workspaceBookmarks":{fixture.root_path.to_str().unwrap():{outside.to_str().unwrap():[{"line":1,"previewText":"outside"}]}}})).unwrap()).unwrap();
    fixture.reload();
    assert!(fixture
        .read()
        .files
        .iter()
        .all(|file| file.path != outside.to_string_lossy()));
    fixture.write();
    assert!(
        raw(&books)["workspaceBookmarks"][fixture.root_path.to_str().unwrap()]
            .get(outside.to_str().unwrap())
            .is_some()
    );
    assert_eq!(fs::read_to_string(outside).unwrap(), "outside");
}

#[test]
fn close_or_switch_during_open_cannot_register_a_late_unopened_file() {
    for close in [false, true] {
        let mut fixture = Fixture::new();
        let path = fixture.root_path.join("unopened.txt");
        fs::write(&path, "unopened").unwrap();
        let id = store_bookmark(&mut fixture, &path);
        let result = fixture.state.open_annotation_before_register(
            &fixture.documents,
            &fixture.root.id,
            &id,
            || {
                if close {
                    fixture.state.close(&fixture.root.id).unwrap();
                } else {
                    select(&fixture.state, &fixture.root_path);
                }
            },
        );
        assert_eq!(result.err().unwrap().code, "workspaceChanged");
        assert_eq!(fixture.documents.0.lock().unwrap().len(), 1);
    }
}

#[test]
fn missing_non_file_binary_and_oversized_targets_do_not_register_documents() {
    for kind in ["missing", "directory", "binary", "large"] {
        let mut fixture = Fixture::new();
        let path = fixture.root_path.join("unopened.txt");
        let id = store_bookmark(&mut fixture, &path);
        match kind {
            "missing" => {}
            "directory" => fs::create_dir(&path).unwrap(),
            "binary" => fs::write(&path, b"a\x00b").unwrap(),
            "large" => fs::File::create(&path)
                .unwrap()
                .set_len(MAX_FILE_BYTES + 1)
                .unwrap(),
            _ => unreachable!(),
        }
        let error = fixture
            .state
            .open_annotation(&fixture.documents, &fixture.root.id, &id)
            .err()
            .unwrap();
        assert_eq!(
            error.code,
            match kind {
                "missing" => "io",
                "directory" => "notFile",
                "binary" => "binary",
                "large" => "tooLarge",
                _ => unreachable!(),
            }
        );
        assert_eq!(fixture.documents.0.lock().unwrap().len(), 1);
        assert_eq!(
            fixture
                .read()
                .files
                .iter()
                .find(|file| file.record_id == id)
                .unwrap()
                .bookmarks
                .len(),
            1
        );
    }
}

#[test]
#[cfg(unix)]
fn final_or_ancestor_link_and_fifo_targets_are_rejected_without_reading_outside() {
    use std::{
        ffi::CString,
        os::unix::{ffi::OsStrExt, fs::symlink},
        time::Instant,
    };
    for kind in ["final-link", "parent-link", "pipe"] {
        let mut fixture = Fixture::new();
        fs::create_dir(fixture.root_path.join("parent")).unwrap();
        let path = fixture.root_path.join("parent/unopened.txt");
        let outside = fixture.base.join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("unopened.txt"), "outside").unwrap();
        let id = store_bookmark(&mut fixture, &path);
        match kind {
            "final-link" => symlink(outside.join("unopened.txt"), &path).unwrap(),
            "parent-link" => {
                fs::rename(
                    fixture.root_path.join("parent"),
                    fixture.root_path.join("old-parent"),
                )
                .unwrap();
                symlink(&outside, fixture.root_path.join("parent")).unwrap();
            }
            "pipe" => {
                let native = CString::new(path.as_os_str().as_bytes()).unwrap();
                assert_eq!(unsafe { libc::mkfifo(native.as_ptr(), 0o600) }, 0);
            }
            _ => unreachable!(),
        }
        let start = Instant::now();
        let error = fixture
            .state
            .open_annotation(&fixture.documents, &fixture.root.id, &id)
            .err()
            .unwrap();
        assert_eq!(
            error.code,
            if kind == "pipe" {
                "notFile"
            } else {
                "workspaceLink"
            }
        );
        assert!(start.elapsed().as_secs() < 2);
        assert_eq!(fixture.documents.0.lock().unwrap().len(), 1);
        assert_eq!(
            fs::read_to_string(outside.join("unopened.txt")).unwrap(),
            "outside"
        );
    }
}

#[test]
#[cfg(unix)]
fn linked_annotation_data_is_not_overwritten_and_memory_changes_are_retained() {
    use std::os::unix::fs::symlink;
    let mut fixture = Fixture::new();
    let outside = fixture.base.join("outside-data.json");
    fs::write(&outside, "original linked target").unwrap();
    symlink(&outside, fixture.data.join("workspace_line_markers.json")).unwrap();
    fixture.reload();
    let saved = fixture.write();
    assert_eq!(saved.warnings[0].kind, "markers");
    assert_eq!(saved.warnings[0].code, "workspaceAnnotationsRead");
    assert_eq!(saved.files[0].markers.len(), 1);
    assert_eq!(
        fs::read_to_string(outside).unwrap(),
        "original linked target"
    );
}
