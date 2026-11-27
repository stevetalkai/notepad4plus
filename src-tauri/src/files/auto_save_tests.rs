use super::{
    auto_save_commands::{auto_save, AutoSaveRequest},
    commands::{release, save_to_path, SaveRequest},
    disk_state::DiskState,
    snapshots::{FileSnapshots, SnapshotStore},
    storage, FileSessions, MAX_FILE_BYTES,
};
use std::{fs, path::PathBuf, sync::Mutex};

struct Fixture {
    folder: tempfile::TempDir,
    path: PathBuf,
    state: FileSessions,
    history: FileSnapshots,
}

impl Fixture {
    fn new(encoding: &str) -> Self {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("document.txt");
        fs::write(&path, "original").unwrap();
        let (record, _) = storage::read_document(&path, Some(encoding)).unwrap();
        let path = record.path.clone();
        let state = FileSessions::default();
        state.0.lock().unwrap().insert("known".into(), record);
        let history = FileSnapshots(Mutex::new(SnapshotStore::load(
            folder.path().join("history"),
            folder.path().join("preferences.json"),
        )));
        Self {
            folder,
            path,
            state,
            history,
        }
    }

    fn request(&self, text: &str) -> AutoSaveRequest {
        let records = self.state.0.lock().unwrap();
        let record = &records["known"];
        AutoSaveRequest {
            id: "known".into(),
            text: text.into(),
            encoding: record.encoding.clone(),
            version: record.version.clone(),
        }
    }

    fn baseline(&self) -> String {
        self.state.0.lock().unwrap()["known"].saved_text.to_string()
    }
}

#[test]
fn automatic_save_updates_exact_bytes_version_baseline_and_history() {
    let fixture = Fixture::new("utf-8");
    let request = fixture.request("中文😀\r\n第二行\r末行\n");
    let before = request.version.clone();
    let result = auto_save(&fixture.state, &fixture.history, request).unwrap();
    assert!(result.warning.is_none());
    assert_eq!(
        fs::read_to_string(&fixture.path).unwrap(),
        "中文😀\r\n第二行\r末行\n"
    );
    assert_eq!(fixture.baseline(), "中文😀\r\n第二行\r末行\n");
    assert_ne!(result.document.version, before);
    assert_eq!(
        result.document.version,
        storage::current_version(&fixture.path).unwrap().unwrap()
    );
    assert_eq!(result.document.id, "known");
    assert!(result.document.text.is_empty()); // The editor already owns this captured text.
    let store = fixture.history.0.lock().unwrap();
    let items = store.list(&fixture.path).unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(
        store.read(&fixture.path, &items[0].id).unwrap().text,
        fixture.baseline()
    );
}

#[test]
fn automatic_history_failure_still_commits_body_with_warning_and_manual_failure_still_aborts() {
    let fixture = Fixture::new("utf-8");
    fs::write(fixture.folder.path().join("history"), "not a directory").unwrap();
    let auto_request = fixture.request("automatic content");
    let manual: SaveRequest = serde_json::from_value(serde_json::json!({
        "id": "known", "name": "document.txt", "text": "manual content", "saveAs": false,
        "version": auto_request.version, "encoding": auto_request.encoding,
    }))
    .unwrap();
    let error = save_to_path(
        &fixture.state,
        &fixture.history,
        manual,
        Some(fixture.path.clone()),
        false,
    )
    .err()
    .unwrap();
    assert_eq!(error.code, "snapshot");
    assert_eq!(fs::read_to_string(&fixture.path).unwrap(), "original");
    assert_eq!(fixture.baseline(), "original");
    let result = auto_save(
        &fixture.state,
        &fixture.history,
        fixture.request("automatic content"),
    )
    .unwrap();
    assert_eq!(result.warning.unwrap().code, "snapshot");
    assert_eq!(
        fs::read_to_string(&fixture.path).unwrap(),
        "automatic content"
    );
    assert_eq!(fixture.baseline(), "automatic content");
    assert_eq!(result.document.version, fixture.request("").version);
}

#[test]
fn automatic_requests_reject_save_as_paths_missing_versions_and_unknown_or_released_ids() {
    let fixture = Fixture::new("utf-8");
    let request = fixture.request("new");
    let value = serde_json::json!({ "id": "known", "text": "new", "encoding": "utf-8", "version": request.version });
    for key in ["saveAs", "path", "name"] {
        let mut invalid = value.clone();
        invalid[key] = serde_json::json!(true);
        assert!(serde_json::from_value::<AutoSaveRequest>(invalid).is_err());
    }
    let mut invalid = value;
    invalid.as_object_mut().unwrap().remove("version");
    assert!(serde_json::from_value::<AutoSaveRequest>(invalid).is_err());
    for id in ["new-document", fixture.path.to_str().unwrap()] {
        let mut request = fixture.request("new");
        request.id = id.into();
        assert_eq!(
            auto_save(&fixture.state, &fixture.history, request)
                .err()
                .unwrap()
                .code,
            "missingDocument"
        );
    }
    let request = fixture.request("new");
    release(&fixture.state, &DiskState::default(), "known", true).unwrap();
    assert_eq!(
        auto_save(&fixture.state, &fixture.history, request)
            .err()
            .unwrap()
            .code,
        "missingDocument"
    );
    assert_eq!(fs::read_to_string(&fixture.path).unwrap(), "original");
    assert_eq!(fs::read_dir(fixture.folder.path()).unwrap().count(), 1);
}

#[test]
fn stale_in_memory_versions_or_encodings_fail_without_writing_or_history() {
    let fixture = Fixture::new("utf-8");
    let mut request = fixture.request("new");
    request.version = "stale".into();
    assert_eq!(
        auto_save(&fixture.state, &fixture.history, request)
            .err()
            .unwrap()
            .code,
        "externalChange"
    );
    let mut request = fixture.request("new");
    request.encoding = "utf-16le".into();
    assert_eq!(
        auto_save(&fixture.state, &fixture.history, request)
            .err()
            .unwrap()
            .code,
        "documentChanged"
    );
    assert_eq!(fixture.baseline(), "original");
    assert_eq!(fs::read_to_string(&fixture.path).unwrap(), "original");
    assert!(fixture
        .history
        .0
        .lock()
        .unwrap()
        .list(&fixture.path)
        .unwrap()
        .is_empty());
}

#[test]
fn externally_changed_or_deleted_destinations_are_not_overwritten_or_recreated() {
    let fixture = Fixture::new("utf-8");
    fs::write(&fixture.path, "external content").unwrap();
    assert_eq!(
        auto_save(
            &fixture.state,
            &fixture.history,
            fixture.request("local content")
        )
        .err()
        .unwrap()
        .code,
        "externalChange"
    );
    assert_eq!(
        fs::read_to_string(&fixture.path).unwrap(),
        "external content"
    );
    assert_eq!(fixture.baseline(), "original");
    fs::remove_file(&fixture.path).unwrap();
    assert_eq!(
        auto_save(
            &fixture.state,
            &fixture.history,
            fixture.request("local content")
        )
        .err()
        .unwrap()
        .code,
        "externalChange"
    );
    assert!(!fixture.path.exists());
    assert_eq!(fixture.baseline(), "original");
    assert!(fixture
        .history
        .0
        .lock()
        .unwrap()
        .list(&fixture.path)
        .unwrap()
        .is_empty());
}

#[test]
fn readonly_unrepresentable_and_oversized_body_fail_without_clearing_baseline() {
    let fixture = Fixture::new("latin-1");
    let request = fixture.request("中文");
    assert_eq!(
        auto_save(&fixture.state, &fixture.history, request)
            .err()
            .unwrap()
            .code,
        "unrepresentable"
    );
    let original = fs::metadata(&fixture.path).unwrap().permissions();
    let mut readonly = original.clone();
    readonly.set_readonly(true);
    fs::set_permissions(&fixture.path, readonly).unwrap();
    let result = auto_save(&fixture.state, &fixture.history, fixture.request("new"));
    fs::set_permissions(&fixture.path, original).unwrap();
    assert_eq!(result.err().unwrap().code, "readOnly");
    let huge = "a".repeat(MAX_FILE_BYTES as usize + 1);
    assert_eq!(
        auto_save(&fixture.state, &fixture.history, fixture.request(&huge))
            .err()
            .unwrap()
            .code,
        "tooLarge"
    );
    assert_eq!(fixture.baseline(), "original");
    assert_eq!(fs::read_to_string(&fixture.path).unwrap(), "original");
    assert!(fixture
        .history
        .0
        .lock()
        .unwrap()
        .list(&fixture.path)
        .unwrap()
        .is_empty());
}

#[test]
fn occupied_file_state_returns_retryable_busy_and_releases_after_success() {
    let fixture = Fixture::new("utf-8");
    let request = fixture.request("new");
    let guard = fixture.state.0.lock().unwrap();
    assert_eq!(
        auto_save(&fixture.state, &fixture.history, request)
            .err()
            .unwrap()
            .code,
        "saveBusy"
    );
    drop(guard);
    assert!(auto_save(&fixture.state, &fixture.history, fixture.request("new")).is_ok());
    assert!(fixture.state.0.try_lock().is_ok());
}

#[test]
fn an_earlier_automatic_request_cannot_overwrite_a_successful_manual_save() {
    let fixture = Fixture::new("utf-8");
    let old_auto = fixture.request("old automatic content");
    let manual: SaveRequest = serde_json::from_value(serde_json::json!({
        "id": "known", "name": "document.txt", "text": "latest manual content", "saveAs": false,
        "version": old_auto.version, "encoding": "utf-8",
    }))
    .unwrap();
    save_to_path(
        &fixture.state,
        &fixture.history,
        manual,
        Some(fixture.path.clone()),
        false,
    )
    .unwrap();
    assert_eq!(
        auto_save(&fixture.state, &fixture.history, old_auto)
            .err()
            .unwrap()
            .code,
        "externalChange"
    );
    assert_eq!(
        fs::read_to_string(&fixture.path).unwrap(),
        "latest manual content"
    );
    assert_eq!(fixture.baseline(), "latest manual content");
    assert!(auto_save(
        &fixture.state,
        &fixture.history,
        fixture.request("new edit after manual save")
    )
    .is_ok());
    assert_eq!(fixture.baseline(), "new edit after manual save");
}
