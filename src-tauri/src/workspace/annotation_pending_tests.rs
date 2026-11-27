use super::{
    annotation_models::{AnnotationClearRequest, AnnotationSnapshot},
    annotation_tests::{request, Fixture},
};
use std::fs;

fn clear_request(fixture: &Fixture, snapshot: &AnnotationSnapshot) -> AnnotationClearRequest {
    AnnotationClearRequest {
        workspace_id: fixture.root.id.clone(),
        revision: snapshot.revision,
    }
}

fn pending(snapshot: &AnnotationSnapshot, kind: &str, code: &str, expected: bool) {
    let warning = snapshot
        .warnings
        .iter()
        .find(|warning| warning.kind == kind)
        .unwrap();
    assert_eq!(warning.code, code);
    assert_eq!(warning.pending_save, expected);
    let public = serde_json::to_value(warning).unwrap();
    assert_eq!(public["pendingSave"], expected);
    assert!(public.get("pending_save").is_none());
}

#[test]
fn initial_corrupt_file_and_empty_write_or_clear_do_not_claim_unsaved_records() {
    let mut fixture = Fixture::new();
    let books = fixture.data.join("workspace_bookmarks.json");
    fs::write(&books, b"{initial bad JSON").unwrap();
    fixture.reload();
    pending(
        &fixture.read(),
        "bookmarks",
        "workspaceAnnotationsRead",
        false,
    );
    let mut empty = fixture.request();
    empty.bookmarks.clear();
    empty.markers.clear();
    let unchanged = fixture
        .state
        .write_annotations(&fixture.documents, empty, false)
        .unwrap();
    pending(&unchanged, "bookmarks", "workspaceAnnotationsRead", false);
    let cleared = fixture
        .state
        .clear_annotation_bookmarks(&fixture.documents, clear_request(&fixture, &unchanged))
        .unwrap();
    pending(&cleared, "bookmarks", "workspaceAnnotationsRead", false);
    assert_eq!(fs::read(books).unwrap(), b"{initial bad JSON");
}

#[test]
fn read_blocked_files_report_local_changes_independently_until_records_are_reverted() {
    let mut fixture = Fixture::new();
    let books = fixture.data.join("workspace_bookmarks.json");
    let markers = fixture.data.join("workspace_line_markers.json");
    fs::write(&books, b"{preserve books").unwrap();
    fs::write(&markers, b"{preserve markers").unwrap();
    fixture.reload();
    let changed = fixture.write();
    pending(&changed, "bookmarks", "workspaceAnnotationsRead", true);
    pending(&changed, "markers", "workspaceAnnotationsRead", true);
    let retried = fixture
        .state
        .retry_annotation_persistence(&fixture.documents, clear_request(&fixture, &changed))
        .unwrap();
    assert_eq!(retried.revision, changed.revision);
    pending(&retried, "bookmarks", "workspaceAnnotationsRead", true);
    pending(&retried, "markers", "workspaceAnnotationsRead", true);
    let cleared = fixture
        .state
        .clear_annotation_bookmarks(&fixture.documents, clear_request(&fixture, &retried))
        .unwrap();
    pending(&cleared, "bookmarks", "workspaceAnnotationsRead", false);
    pending(&cleared, "markers", "workspaceAnnotationsRead", true);
    let mut reverted = request(&cleared, &fixture.document.id);
    reverted.bookmarks.clear();
    reverted.markers.clear();
    let reverted = fixture
        .state
        .write_annotations(&fixture.documents, reverted, false)
        .unwrap();
    pending(&reverted, "bookmarks", "workspaceAnnotationsRead", false);
    pending(&reverted, "markers", "workspaceAnnotationsRead", false);
    assert_eq!(fs::read(books).unwrap(), b"{preserve books");
    assert_eq!(fs::read(markers).unwrap(), b"{preserve markers");
}

#[test]
fn write_failure_is_pending_until_retry_succeeds_but_an_unchanged_write_is_not_pending() {
    let fixture = Fixture::new();
    let books = fixture.data.join("workspace_bookmarks.json");
    fs::create_dir(&books).unwrap();
    let failed = fixture.write();
    pending(&failed, "bookmarks", "workspaceAnnotationsWrite", true);
    fs::remove_dir(&books).unwrap();
    let saved = fixture
        .state
        .retry_annotation_persistence(&fixture.documents, clear_request(&fixture, &failed))
        .unwrap();
    assert!(saved.warnings.is_empty());
    assert_eq!(saved.revision, failed.revision);
    assert_eq!(saved.files[0].bookmarks, failed.files[0].bookmarks);
    let original = fs::read(&books).unwrap();
    fs::write(&books, b"external edit").unwrap();
    let unchanged = fixture.write();
    pending(&unchanged, "bookmarks", "workspaceAnnotationsWrite", false);
    assert_eq!(fs::read(&books).unwrap(), b"external edit");
    fs::write(&books, original).unwrap();
    let retried = fixture
        .state
        .retry_annotation_persistence(&fixture.documents, clear_request(&fixture, &unchanged))
        .unwrap();
    assert!(retried.warnings.is_empty());
}

#[test]
fn reverting_failed_changes_to_the_last_successful_save_clears_pending_without_overwriting() {
    let fixture = Fixture::new();
    let saved = fixture.write();
    let books = fixture.data.join("workspace_bookmarks.json");
    let backup = fixture.data.join("saved-bookmarks.json");
    let original = fs::read(&books).unwrap();
    fs::rename(&books, &backup).unwrap();
    fs::create_dir(&books).unwrap();
    let mut change = request(&saved, &fixture.document.id);
    change.bookmarks[0].preview_text = "new unsaved preview".into();
    let changed = fixture
        .state
        .write_annotations(&fixture.documents, change, false)
        .unwrap();
    pending(&changed, "bookmarks", "workspaceAnnotationsWrite", true);
    let restored = fixture.write();
    pending(&restored, "bookmarks", "workspaceAnnotationsWrite", false);
    assert_eq!(restored.files[0].bookmarks, saved.files[0].bookmarks);
    assert_eq!(fs::read(backup).unwrap(), original);
    assert!(books.is_dir());
}

#[cfg(unix)]
#[test]
fn non_utf8_filename_records_remain_pending_after_json_serialization_failure() {
    use super::annotation_store::AnnotationStore;
    use std::{ffi::OsString, os::unix::ffi::OsStringExt};

    let fixture = Fixture::new();
    let invalid_path = fixture
        .root_path
        .join(OsString::from_vec(b"invalid-\xff.txt".to_vec()));
    // macOS volumes can reject such filenames. Exercise native path serialization directly;
    // the data-file writes still operate on our real temporary directory.
    let mut store = AnnotationStore::load(Some(&fixture.data));
    let records = fixture.request();
    store.write(
        &fixture.root_path,
        None,
        Some(&invalid_path),
        records.bookmarks,
        records.markers.into_iter().map(Into::into).collect(),
    );
    let failed = store.warnings();
    assert_eq!(failed.len(), 2);
    assert!(failed
        .iter()
        .all(|warning| warning.code == "workspaceAnnotationsWrite" && warning.pending_save));
    store.retry_persistence();
    assert!(store
        .warnings()
        .iter()
        .all(|warning| warning.code == "workspaceAnnotationsWrite" && warning.pending_save));
    assert!(!fixture.data.join("workspace_bookmarks.json").exists());
    assert!(!fixture.data.join("workspace_line_markers.json").exists());
    store.write(
        &fixture.root_path,
        Some(&invalid_path),
        None,
        vec![],
        vec![],
    );
    assert!(store.warnings().is_empty());
    assert_eq!(
        fs::read_to_string(fixture.root_path.join("file.txt")).unwrap(),
        fixture.document.text
    );
}
