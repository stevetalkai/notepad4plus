use super::{
    annotation_models::{AnnotationClearRequest, AnnotationSnapshot},
    annotation_tests::{raw, request, Fixture},
    tests::select,
};
use std::{fs, path::Path};

fn unchanged_file(path: &Path, before: &fs::Metadata) {
    let after = fs::metadata(path).unwrap();
    assert_eq!(after.modified().unwrap(), before.modified().unwrap());
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        assert_eq!(after.ino(), before.ino());
    }
}

fn retry(fixture: &Fixture, snapshot: &AnnotationSnapshot) -> AnnotationClearRequest {
    AnnotationClearRequest {
        workspace_id: fixture.root.id.clone(),
        revision: snapshot.revision,
    }
}

#[test]
fn outside_move_write_failure_retries_current_memory_without_document_handle_or_revision_change() {
    let fixture = Fixture::new();
    let saved = fixture.write();
    let books = fixture.data.join("workspace_bookmarks.json");
    let backup = fixture.data.join("original-bookmarks.json");
    fs::rename(&books, &backup).unwrap();
    fs::create_dir(&books).unwrap();
    let destination = fixture.base.join("outside.txt");
    fixture.save_as(&destination);
    let moved = fixture
        .state
        .write_annotations(
            &fixture.documents,
            request(&saved, &fixture.document.id),
            true,
        )
        .unwrap();
    assert!(moved.files.is_empty());
    assert_eq!(moved.warnings.len(), 1);
    assert_eq!(moved.warnings[0].kind, "bookmarks");
    assert_eq!(moved.warnings[0].code, "workspaceAnnotationsWrite");
    let marker_bytes = fs::read(fixture.data.join("workspace_line_markers.json")).unwrap();
    let marker_metadata = fs::metadata(fixture.data.join("workspace_line_markers.json")).unwrap();
    // The document may already be closed; the failed removal must still be retryable.
    fixture.documents.0.lock().unwrap().clear();
    fs::remove_dir(&books).unwrap();
    fs::rename(&backup, &books).unwrap();
    let result = fixture
        .state
        .retry_annotation_persistence(&fixture.documents, retry(&fixture, &moved))
        .unwrap();
    assert_eq!(result.revision, moved.revision);
    assert!(result.files.is_empty());
    assert!(result.warnings.is_empty());
    assert!(raw(&books)["workspaceBookmarks"]
        .as_object()
        .unwrap()
        .is_empty());
    assert_eq!(
        fs::read(fixture.data.join("workspace_line_markers.json")).unwrap(),
        marker_bytes
    );
    unchanged_file(
        &fixture.data.join("workspace_line_markers.json"),
        &marker_metadata,
    );
    assert_eq!(
        fs::read_to_string(destination).unwrap(),
        fixture.document.text
    );
}

#[test]
fn retry_rejects_stale_revision_or_old_root_before_any_file_write() {
    let fixture = Fixture::new();
    let books = fixture.data.join("workspace_bookmarks.json");
    fs::create_dir(&books).unwrap();
    let failed = fixture.write();
    fs::remove_dir(&books).unwrap();
    let mut stale = retry(&fixture, &failed);
    stale.revision = stale.revision.saturating_sub(1);
    assert_eq!(
        fixture
            .state
            .retry_annotation_persistence(&fixture.documents, stale)
            .unwrap_err()
            .code,
        "workspaceAnnotationsChanged"
    );
    assert!(!books.exists());
    select(&fixture.state, &fixture.root_path);
    assert_eq!(
        fixture
            .state
            .retry_annotation_persistence(&fixture.documents, retry(&fixture, &failed))
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
    assert!(!books.exists());
}

#[test]
fn retry_never_overwrites_a_read_blocked_corrupt_file_even_when_session_records_changed() {
    let mut fixture = Fixture::new();
    let books = fixture.data.join("workspace_bookmarks.json");
    fs::write(&books, b"{bad preserved file").unwrap();
    fixture.reload();
    let changed = fixture.write();
    let result = fixture
        .state
        .retry_annotation_persistence(&fixture.documents, retry(&fixture, &changed))
        .unwrap();
    assert_eq!(result.revision, changed.revision);
    assert_eq!(result.files[0].bookmarks, changed.files[0].bookmarks);
    assert_eq!(result.warnings[0].code, "workspaceAnnotationsRead");
    assert_eq!(fs::read(books).unwrap(), b"{bad preserved file");
}

#[test]
fn retry_keeps_external_change_warning_and_does_not_rewrite_files_without_write_failure() {
    let fixture = Fixture::new();
    let saved = fixture.write();
    let books = fixture.data.join("workspace_bookmarks.json");
    let markers = fixture.data.join("workspace_line_markers.json");
    let original = fs::read(&books).unwrap();
    fs::write(&books, b"external replacement").unwrap();
    let failed = fixture.write();
    let marker_bytes = fs::read(&markers).unwrap();
    let marker_metadata = fs::metadata(&markers).unwrap();
    let result = fixture
        .state
        .retry_annotation_persistence(&fixture.documents, retry(&fixture, &failed))
        .unwrap();
    assert_eq!(result.revision, failed.revision);
    assert_eq!(result.warnings[0].code, "workspaceAnnotationsWrite");
    assert_eq!(fs::read(&books).unwrap(), b"external replacement");
    assert_eq!(fs::read(&markers).unwrap(), marker_bytes);
    unchanged_file(&markers, &marker_metadata);
    fs::write(&books, original).unwrap();
    let restored = fixture
        .state
        .retry_annotation_persistence(&fixture.documents, retry(&fixture, &result))
        .unwrap();
    assert!(restored.warnings.is_empty());
    assert_eq!(restored.revision, failed.revision);
    assert_eq!(restored.files[0].bookmarks, saved.files[0].bookmarks);
}
