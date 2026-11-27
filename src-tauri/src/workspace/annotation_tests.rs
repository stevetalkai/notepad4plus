use super::{
    annotation_models::{AnnotationClearRequest, AnnotationSnapshot, AnnotationWriteRequest},
    session::WorkspaceInfo,
    tests::{entries, select},
    WorkspaceSessions,
};
use crate::files::{
    commands::{save_to_path, SaveRequest},
    snapshots::{FileSnapshots, SnapshotStore},
    DocumentFile, FileSessions,
};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

pub(super) struct Fixture {
    pub _folder: tempfile::TempDir,
    pub base: PathBuf,
    pub data: PathBuf,
    pub root_path: PathBuf,
    pub root: WorkspaceInfo,
    pub state: WorkspaceSessions,
    pub documents: FileSessions,
    pub document: DocumentFile,
}

impl Fixture {
    pub fn new() -> Self {
        let folder = tempfile::tempdir().unwrap();
        let base = folder.path().canonicalize().unwrap();
        let data = base.join("data");
        let root_path = base.join("root");
        fs::create_dir(&root_path).unwrap();
        fs::create_dir(&data).unwrap();
        fs::write(root_path.join("file.txt"), "one\r\ntwo\nthree").unwrap();
        let state = WorkspaceSessions::load_with_annotations(base.join("records.json"), &data);
        let root = select(&state, &root_path);
        let documents = FileSessions::default();
        let node = entries(&state, &root).remove(0);
        let document = state.open_file(&documents, &root.id, &node.id).unwrap();
        Self {
            _folder: folder,
            base,
            data,
            root_path,
            root,
            state,
            documents,
            document,
        }
    }

    pub fn read(&self) -> AnnotationSnapshot {
        self.state
            .read_annotations(&self.documents, &self.root.id)
            .unwrap()
    }
    pub fn request(&self) -> AnnotationWriteRequest {
        request(&self.read(), &self.document.id)
    }
    pub fn write(&self) -> AnnotationSnapshot {
        self.state
            .write_annotations(&self.documents, self.request(), false)
            .unwrap()
    }
    pub fn reload(&mut self) {
        self.state =
            WorkspaceSessions::load_with_annotations(self.base.join("records.json"), &self.data);
        self.root = select(&self.state, &self.root_path);
    }
    pub fn save_as(&self, destination: &Path) -> DocumentFile {
        let snapshots = FileSnapshots(Mutex::new(SnapshotStore::load(
            self.base.join("Snapshots"),
            self.base.join("snapshot-preferences.json"),
        )));
        let request: SaveRequest = serde_json::from_value(json!({"id":self.document.id,"text":self.document.text,"name":"new.txt","saveAs":true,"encoding":"utf-8","version":self.document.version})).unwrap();
        save_to_path(
            &self.documents,
            &snapshots,
            request,
            Some(destination.into()),
            true,
        )
        .unwrap()
        .unwrap()
    }
}

pub(super) fn request(snapshot: &AnnotationSnapshot, document_id: &str) -> AnnotationWriteRequest {
    let file = snapshot
        .files
        .iter()
        .find(|file| file.document_id.as_deref() == Some(document_id))
        .unwrap();
    serde_json::from_value(json!({"workspaceId":snapshot.workspace_id,"revision":snapshot.revision,"recordId":file.record_id,"documentId":document_id,"version":file.version,"bookmarks":[{"line":2,"previewText":" two "}],"markers":[{"line":3,"styleId":"purple","previewText":" three "}]})).unwrap()
}

pub(super) fn raw(path: &Path) -> Value {
    serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
}

#[test]
fn native_membership_includes_empty_registered_files_and_excludes_same_prefix_outside() {
    let fixture = Fixture::new();
    let mut outside = fixture.documents.0.lock().unwrap()[&fixture.document.id].clone();
    outside.path = fixture.base.join("root-other/file.txt");
    fixture
        .documents
        .0
        .lock()
        .unwrap()
        .insert("outside".into(), outside);
    let snapshot = fixture.read();
    assert_eq!(snapshot.root_path, fixture.root_path.to_string_lossy());
    assert_eq!(snapshot.files.len(), 1);
    assert!(snapshot.files[0].bookmarks.is_empty());
    assert!(snapshot.files[0].markers.is_empty());
    assert_eq!(
        snapshot.files[0].document_id.as_deref(),
        Some(fixture.document.id.as_str())
    );
    assert_eq!(
        snapshot.files[0].version.as_deref(),
        Some(fixture.document.version.as_str())
    );
    assert_eq!(snapshot.files[0].relative_path, "file.txt");
    assert!(uuid::Uuid::parse_str(&snapshot.files[0].record_id).is_ok());
    let public = serde_json::to_value(snapshot).unwrap();
    assert!(public.get("rootPath").is_some());
    assert!(public["files"][0].get("recordId").is_some());
}

#[test]
fn two_main_json_files_round_trip_sorted_deduplicated_records_and_six_colors() {
    let mut fixture = Fixture::new();
    let mut write = fixture.request();
    write.bookmarks = serde_json::from_value(json!([{"line":3,"previewText":"old"},{"line":0,"previewText":"ignored"},{"line":2,"previewText":" \t two \n"},{"line":3,"previewText":"last"}])).unwrap();
    write.markers = serde_json::from_value(json!([{"line":8,"styleId":"unknown","previewText":" fallback "},{"line":3,"styleId":"blue","previewText":"old"},{"line":3,"styleId":"red","previewText":"last"},{"line":-1,"styleId":"gray","previewText":"ignored"}])).unwrap();
    let result = fixture
        .state
        .write_annotations(&fixture.documents, write, false)
        .unwrap();
    assert!(result.warnings.is_empty());
    assert_eq!(result.revision, 1);
    assert_eq!(
        result.files[0]
            .bookmarks
            .iter()
            .map(|record| record.line)
            .collect::<Vec<_>>(),
        [2, 3]
    );
    assert_eq!(result.files[0].bookmarks[0].preview_text, "two");
    assert_eq!(result.files[0].markers[0].style_id, "red");
    assert_eq!(result.files[0].markers[1].style_id, "green");
    let books = raw(&fixture.data.join("workspace_bookmarks.json"));
    let markers = raw(&fixture.data.join("workspace_line_markers.json"));
    let root = fixture.root_path.to_str().unwrap();
    let path = fixture.document.path.as_str();
    assert_eq!(
        books["workspaceBookmarks"][root][path][0]["previewText"],
        "two"
    );
    assert_eq!(markers["workspaceMarkers"][root][path][0]["styleID"], "red");
    assert!(markers["workspaceMarkers"][root][path][0]
        .get("styleId")
        .is_none());
    fixture.reload();
    let loaded = fixture.read();
    assert_eq!(loaded.files[0].bookmarks, result.files[0].bookmarks);
    assert_eq!(loaded.files[0].markers, result.files[0].markers);
}

#[test]
fn legacy_integer_markers_load_as_green_without_writing_during_read() {
    let mut fixture = Fixture::new();
    let path = fixture.data.join("workspace_line_markers.json");
    let original = serde_json::to_vec(&json!({"workspaceMarkers":{fixture.root_path.to_str().unwrap():{fixture.document.path.as_str():[3,1,3,0,-1]}}})).unwrap();
    fs::write(&path, &original).unwrap();
    fixture.reload();
    let snapshot = fixture.read();
    assert_eq!(
        snapshot.files[0]
            .markers
            .iter()
            .map(|record| record.line)
            .collect::<Vec<_>>(),
        [1, 3]
    );
    assert!(snapshot.files[0]
        .markers
        .iter()
        .all(|record| record.style_id == "green"));
    assert_eq!(fs::read(path).unwrap(), original);
}

#[test]
fn all_six_saved_styles_survive_disk_reload_without_losing_their_colors() {
    let mut fixture = Fixture::new();
    let mut write = fixture.request();
    let colors = ["green", "blue", "yellow", "red", "purple", "gray"];
    write.markers = colors
        .iter()
        .enumerate()
        .map(|(index, color)| super::annotation_models::MarkerLine {
            line: index as i64 + 1,
            style_id: (*color).into(),
            preview_text: format!(" row{} ", index + 1),
        })
        .collect();
    fixture
        .state
        .write_annotations(&fixture.documents, write, false)
        .unwrap();
    fixture.reload();
    let loaded = fixture.read();
    assert_eq!(
        loaded.files[0]
            .markers
            .iter()
            .map(|record| record.style_id.as_str())
            .collect::<Vec<_>>(),
        colors
    );
    assert!(loaded.warnings.is_empty());
}

#[test]
fn corrupt_one_file_is_protected_and_other_file_and_session_records_still_work() {
    for corrupted in ["workspace_bookmarks.json", "workspace_line_markers.json"] {
        let mut fixture = Fixture::new();
        fs::write(fixture.data.join(corrupted), "{bad original").unwrap();
        fixture.reload();
        let result = fixture.write();
        assert_eq!(result.warnings.len(), 1);
        assert_eq!(result.warnings[0].code, "workspaceAnnotationsRead");
        assert_eq!(
            fs::read(fixture.data.join(corrupted)).unwrap(),
            b"{bad original"
        );
        assert_eq!(result.files[0].bookmarks.len(), 1);
        assert_eq!(result.files[0].markers.len(), 1);
        let other = if corrupted == "workspace_bookmarks.json" {
            "workspace_line_markers.json"
        } else {
            "workspace_bookmarks.json"
        };
        assert!(raw(&fixture.data.join(other)).is_object());
        fixture
            .state
            .clear_annotation_bookmarks(
                &fixture.documents,
                AnnotationClearRequest {
                    workspace_id: fixture.root.id.clone(),
                    revision: result.revision,
                },
            )
            .unwrap();
        assert_eq!(
            fs::read(fixture.data.join(corrupted)).unwrap(),
            b"{bad original"
        );
    }
}

#[test]
fn malformed_record_or_relative_path_protects_whole_data_file() {
    for value in [
        json!({"workspaceMarkers":{"relative-root":{}}}),
        json!({"workspaceMarkers":{} ,"unknown":true}),
        json!({"workspaceMarkers":{"/root":{"/root/file":[{"line":"bad","styleID":"green","previewText":""}]}}}),
    ] {
        let mut fixture = Fixture::new();
        let path = fixture.data.join("workspace_line_markers.json");
        let original = serde_json::to_vec(&value).unwrap();
        fs::write(&path, &original).unwrap();
        fixture.reload();
        let result = fixture.write();
        assert_eq!(result.warnings[0].code, "workspaceAnnotationsRead");
        assert_eq!(fs::read(path).unwrap(), original);
    }
}

#[test]
fn partial_write_failure_keeps_memory_increments_revision_and_can_retry() {
    let fixture = Fixture::new();
    let path = fixture.data.join("workspace_bookmarks.json");
    fs::create_dir(&path).unwrap();
    let result = fixture.write();
    assert_eq!(result.revision, 1);
    assert_eq!(result.warnings.len(), 1);
    assert_eq!(result.warnings[0].kind, "bookmarks");
    assert_eq!(result.warnings[0].code, "workspaceAnnotationsWrite");
    assert_eq!(result.files[0].bookmarks.len(), 1);
    assert!(raw(&fixture.data.join("workspace_line_markers.json"))["workspaceMarkers"].is_object());
    fs::remove_dir(&path).unwrap();
    let result = fixture.write();
    assert_eq!(result.revision, 2);
    assert!(result.warnings.is_empty());
    assert!(raw(&path)["workspaceBookmarks"].is_object());
}

#[test]
fn changed_disk_data_is_not_overwritten_and_read_retains_pending_memory() {
    let fixture = Fixture::new();
    fixture.write();
    let path = fixture.data.join("workspace_line_markers.json");
    fs::write(&path, "externally changed").unwrap();
    let result = fixture.write();
    assert_eq!(result.warnings[0].kind, "markers");
    assert_eq!(result.warnings[0].code, "workspaceAnnotationsWrite");
    assert_eq!(fs::read(path).unwrap(), b"externally changed");
    assert_eq!(fixture.read().files[0].markers.len(), 1);
}

#[test]
fn clear_only_current_root_bookmarks_preserves_markers_and_other_roots() {
    let mut fixture = Fixture::new();
    let other_root = fixture.base.join("other-root");
    let other_file = other_root.join("file.txt");
    fs::write(fixture.data.join("workspace_bookmarks.json"), serde_json::to_vec(&json!({"workspaceBookmarks":{other_root.to_str().unwrap():{other_file.to_str().unwrap():[{"line":1,"previewText":"other"}]}}})).unwrap()).unwrap();
    fixture.reload();
    let saved = fixture.write();
    let marker_bytes = fs::read(fixture.data.join("workspace_line_markers.json")).unwrap();
    let cleared = fixture
        .state
        .clear_annotation_bookmarks(
            &fixture.documents,
            AnnotationClearRequest {
                workspace_id: fixture.root.id.clone(),
                revision: saved.revision,
            },
        )
        .unwrap();
    assert_eq!(cleared.revision, saved.revision + 1);
    assert!(cleared.files[0].bookmarks.is_empty());
    assert_eq!(cleared.files[0].markers.len(), 1);
    assert_eq!(
        fs::read(fixture.data.join("workspace_line_markers.json")).unwrap(),
        marker_bytes
    );
    let books = raw(&fixture.data.join("workspace_bookmarks.json"));
    assert!(books["workspaceBookmarks"]
        .get(fixture.root_path.to_str().unwrap())
        .is_none());
    assert_eq!(
        books["workspaceBookmarks"][other_root.to_str().unwrap()][other_file.to_str().unwrap()][0]
            ["previewText"],
        "other"
    );
}

#[test]
fn stale_revision_unknown_binding_document_or_version_cannot_change_records() {
    let fixture = Fixture::new();
    let before = fixture.read();
    let stale = request(&before, &fixture.document.id);
    fixture.write();
    assert_eq!(
        fixture
            .state
            .write_annotations(&fixture.documents, stale, false)
            .unwrap_err()
            .code,
        "workspaceAnnotationsChanged"
    );
    for kind in ["binding", "document", "version"] {
        let mut invalid = fixture.request();
        match kind {
            "binding" => invalid.record_id = fixture.document.path.clone(),
            "document" => invalid.document_id = "unknown".into(),
            "version" => invalid.version = "old".into(),
            _ => unreachable!(),
        }
        let code = fixture
            .state
            .write_annotations(&fixture.documents, invalid, false)
            .unwrap_err()
            .code;
        assert_eq!(
            code,
            if kind == "version" {
                "externalChange"
            } else {
                "workspaceAnnotationMissing"
            }
        );
    }
    let request = fixture.request();
    fixture
        .documents
        .0
        .lock()
        .unwrap()
        .remove(&fixture.document.id);
    assert_eq!(
        fixture
            .state
            .write_annotations(&fixture.documents, request, false)
            .unwrap_err()
            .code,
        "notFound"
    );
    assert_eq!(fixture.read().revision, 1);
}

#[test]
fn switch_close_and_reattach_do_not_move_or_delete_data_and_old_requests_are_rejected() {
    let fixture = Fixture::new();
    fixture.write();
    let request = fixture.request();
    let books = fs::read(fixture.data.join("workspace_bookmarks.json")).unwrap();
    fixture.state.close(&fixture.root.id).unwrap();
    let reopened = select(&fixture.state, &fixture.root_path);
    assert_eq!(
        fixture
            .state
            .write_annotations(&fixture.documents, request, false)
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
    let snapshot = fixture
        .state
        .read_annotations(&fixture.documents, &reopened.id)
        .unwrap();
    assert_eq!(snapshot.files[0].bookmarks.len(), 1);
    assert_eq!(
        fs::read(fixture.data.join("workspace_bookmarks.json")).unwrap(),
        books
    );
}

#[test]
fn same_id_same_bytes_save_as_requires_explicit_move_and_moves_only_to_native_destination() {
    let fixture = Fixture::new();
    let initial = fixture.write();
    let request_for_write = request(&initial, &fixture.document.id);
    let request_for_move = request(&initial, &fixture.document.id);
    let new_path = fixture.root_path.join("new.txt");
    let saved = fixture.save_as(&new_path);
    assert_eq!(saved.id, fixture.document.id);
    assert_eq!(saved.version, fixture.document.version);
    assert_eq!(
        fixture
            .state
            .write_annotations(&fixture.documents, request_for_write, false)
            .unwrap_err()
            .code,
        "workspaceAnnotationsChanged"
    );
    // A refresh after Save As must keep the source binding usable for the explicit move.
    fixture.read();
    let moved = fixture
        .state
        .write_annotations(&fixture.documents, request_for_move, true)
        .unwrap();
    let destination = moved
        .files
        .iter()
        .find(|file| file.path == saved.path)
        .unwrap();
    assert_eq!(destination.bookmarks.len(), 1);
    assert_eq!(destination.markers.len(), 1);
    assert!(moved
        .files
        .iter()
        .all(|file| file.path != fixture.document.path));
    let books = raw(&fixture.data.join("workspace_bookmarks.json"));
    assert!(
        books["workspaceBookmarks"][fixture.root_path.to_str().unwrap()]
            .get(&fixture.document.path)
            .is_none()
    );
    assert!(
        books["workspaceBookmarks"][fixture.root_path.to_str().unwrap()]
            .get(&saved.path)
            .is_some()
    );
}

#[test]
fn moving_outside_selected_root_only_clears_source_and_preserves_the_open_document() {
    let fixture = Fixture::new();
    let saved = fixture.write();
    let pending = request(&saved, &fixture.document.id);
    let outside = fixture.base.join("outside.txt");
    fixture.save_as(&outside);
    let moved = fixture
        .state
        .write_annotations(&fixture.documents, pending, true)
        .unwrap();
    assert!(moved.files.is_empty());
    assert!(
        raw(&fixture.data.join("workspace_bookmarks.json"))["workspaceBookmarks"]
            .as_object()
            .unwrap()
            .is_empty()
    );
    assert!(
        raw(&fixture.data.join("workspace_line_markers.json"))["workspaceMarkers"]
            .as_object()
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        fixture.documents.0.lock().unwrap()[&fixture.document.id].path,
        outside
    );
    assert_eq!(fs::read_to_string(outside).unwrap(), fixture.document.text);
}

#[test]
fn move_without_real_path_change_or_with_old_root_is_rejected_without_deletion() {
    let fixture = Fixture::new();
    fixture.write();
    assert_eq!(
        fixture
            .state
            .write_annotations(&fixture.documents, fixture.request(), true)
            .unwrap_err()
            .code,
        "workspaceAnnotationsChanged"
    );
    let pending = fixture.request();
    fixture.save_as(&fixture.root_path.join("new.txt"));
    select(&fixture.state, &fixture.root_path);
    assert_eq!(
        fixture
            .state
            .write_annotations(&fixture.documents, pending, true)
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
    let books = raw(&fixture.data.join("workspace_bookmarks.json"));
    assert!(
        books["workspaceBookmarks"][fixture.root_path.to_str().unwrap()]
            .get(&fixture.document.path)
            .is_some()
    );
}

#[test]
fn requests_reject_web_supplied_paths_and_roots() {
    let fixture = Fixture::new();
    let snapshot = fixture.read();
    let mut value = serde_json::to_value(json!({"workspaceId":snapshot.workspace_id,"revision":snapshot.revision,"recordId":snapshot.files[0].record_id,"documentId":fixture.document.id,"version":fixture.document.version,"bookmarks":[],"markers":[]})).unwrap();
    value["path"] = json!("/arbitrary/file");
    assert!(serde_json::from_value::<AnnotationWriteRequest>(value).is_err());
    assert!(
        serde_json::from_value::<super::annotation_models::AnnotationReadRequest>(
            json!({"workspaceId":fixture.root.id,"rootPath":"/other"})
        )
        .is_err()
    );
}
