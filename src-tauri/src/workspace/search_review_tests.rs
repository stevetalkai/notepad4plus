// Read-only review regressions for R06 directory search. These checks preserve
// fixed main's display snapshots; they do not authorize future disk replacement.
use super::{
    search_models::{
        SearchInfo, SearchMode, SearchOpenRequest, SearchRequest, SearchSessionRequest,
        SearchUpdate,
    },
    tests::select,
    WorkspaceSessions,
};
use crate::files::FileSessions;
use std::{
    fs,
    sync::{Arc, Mutex},
};

struct Fixture {
    folder: tempfile::TempDir,
    state: Arc<WorkspaceSessions>,
    workspace_id: String,
    directory_id: String,
}

impl Fixture {
    fn new(text: &str) -> Self {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("file.txt"), text).unwrap();
        let state = Arc::new(WorkspaceSessions::default());
        let root = select(&state, folder.path());
        Self {
            folder,
            state,
            workspace_id: root.id,
            directory_id: root.root_id,
        }
    }
    fn request(&self, query: &str) -> SearchRequest {
        let mut request = SearchRequest::fixture(query);
        request.workspace_id = self.workspace_id.clone();
        request.directory_id = self.directory_id.clone();
        request
    }
    fn session(&self, info: &SearchInfo) -> SearchSessionRequest {
        SearchSessionRequest {
            workspace_id: self.workspace_id.clone(),
            search_id: info.search_id.clone(),
        }
    }
    fn page(&self, info: &SearchInfo) -> SearchUpdate {
        self.state
            .search_page(self.session(info), Arc::new(|_| {}))
            .unwrap()
    }
    fn open(&self, info: &SearchInfo, id: &str) -> SearchOpenRequest {
        SearchOpenRequest {
            workspace_id: self.workspace_id.clone(),
            search_id: info.search_id.clone(),
            match_id: id.into(),
        }
    }
}

#[test]
fn search_review_continuation_retains_main_display_snapshot_after_same_file_changes() {
    let fixture = Fixture::new(&vec!["old hit"; 600].join("\n"));
    let info = fixture.state.start_search(fixture.request("hit")).unwrap();
    let first = fixture.page(&info);
    assert_eq!(first.file_groups[0].matches.len(), 500);
    assert_eq!(first.file_groups[0].matches[0].line_text, "old hit");
    let old_row_id = first.file_groups[0].matches[0].id.clone();
    // Main deliberately rereads a continued file. Retain old displayed rows
    // and document this mixture so replacement never treats it as a snapshot.
    fs::write(
        fixture.folder.path().join("file.txt"),
        vec!["new hit"; 600].join("\n"),
    )
    .unwrap();
    let second = fixture.page(&info);
    let group = &second.file_groups[0];
    assert_eq!(second.scanned_files, 1);
    assert!(second.finished);
    assert_eq!(second.result.total_matches, 600);
    assert_eq!(group.id, first.file_groups[0].id);
    assert_eq!(group.matches[0].id, old_row_id);
    assert_eq!(group.matches[499].line_text, "old hit");
    assert_eq!(
        (
            group.matches[500].line_number,
            group.matches[500].line_text.as_str()
        ),
        (501, "new hit")
    );
    assert_eq!(group.matches[599].line_text, "new hit");
}

#[test]
fn search_review_real_navigation_during_emit_does_not_wait_for_page_lock() {
    let fixture = Fixture::new(&vec!["needle"; 1003].join("\n"));
    let info = fixture
        .state
        .start_search(fixture.request("needle"))
        .unwrap();
    let state = fixture.state.clone();
    let documents = Arc::new(FileSessions::default());
    let captured_documents = documents.clone();
    let request = fixture.session(&info);
    let captured_request = request.clone();
    let opened = Arc::new(Mutex::new(Vec::new()));
    let observed = opened.clone();
    let update = fixture
        .state
        .search_page(
            request,
            Arc::new(move |update| {
                let row = &update.file_groups[0].matches[0];
                let document = state
                    .open_search_result(
                        &captured_documents,
                        SearchOpenRequest {
                            workspace_id: captured_request.workspace_id.clone(),
                            search_id: captured_request.search_id.clone(),
                            match_id: row.id.clone(),
                        },
                    )
                    .unwrap();
                observed.lock().unwrap().push(document.text);
                assert!(state.cancel_search(captured_request.clone()).unwrap());
            }),
        )
        .unwrap();
    assert_eq!(update.result.total_matches, 500);
    assert_eq!(opened.lock().unwrap().len(), 1);
    assert_eq!(documents.0.lock().unwrap().len(), 1);
    let next = fixture.page(&info);
    assert_eq!(next.result.total_matches, 500);
    assert!(!next.finished);
}

#[test]
fn search_review_invalid_new_request_preserves_previous_results_and_navigation() {
    let fixture = Fixture::new("needle");
    let info = fixture
        .state
        .start_search(fixture.request("needle"))
        .unwrap();
    let result = fixture.page(&info);
    let match_id = result.file_groups[0].matches[0].id.clone();
    let mut invalid_requests = vec![fixture.request(" \n ")];
    let mut regex = fixture.request("[");
    regex.is_regex = true;
    invalid_requests.push(regex);
    let mut glob = fixture.request("needle");
    glob.glob_pattern = "[".into();
    invalid_requests.push(glob);
    let mut multi = fixture.request("needle");
    multi.mode = SearchMode::MultiKeywordLine;
    invalid_requests.push(multi);
    for invalid in invalid_requests {
        assert!(fixture.state.start_search(invalid).is_err());
        let retained = fixture.page(&info);
        assert_eq!(retained.file_groups[0].matches[0].id, match_id);
        assert!(fixture
            .state
            .open_search_result(&FileSessions::default(), fixture.open(&info, &match_id))
            .is_ok());
    }
}

#[test]
fn search_review_advanced_regex_reports_effective_standard_mode() {
    let fixture = Fixture::new("needle");
    for mode in [
        SearchMode::MultiKeywordLine,
        SearchMode::MultiKeywordParagraph,
    ] {
        let mut request = fixture.request(r"(?<=n)eedle");
        request.is_regex = true;
        request.mode = mode;
        let info = fixture.state.start_search(request).unwrap();
        let result = fixture.page(&info);
        assert_eq!(result.result.mode, SearchMode::Standard);
        assert_eq!(result.result.total_matches, 1);
        assert_eq!(result.file_groups[0].matches[0].start_column, 2);
    }
}

#[test]
fn search_review_native_stack_error_cancels_continuation_and_preserves_displayed_rows() {
    use std::{sync::mpsc, time::Duration};

    // Verified with the actual ICU C API, without changing its default limits:
    // (A)*B against 500,000 A characters returns U_REGEX_STACK_OVERFLOW.
    // The error line follows a complete first page, making preservation of
    // already displayed results deterministic regardless of worker ordering.
    let text = format!("{}\n{}", vec!["AB"; 500].join("\n"), "A".repeat(500_000));
    assert!(text.len() as u64 <= super::search_read::MAX_SEARCH_BYTES);
    let fixture = Fixture::new(&text);
    let mut request = fixture.request("(A)*B");
    request.is_regex = true;
    let info = fixture.state.start_search(request).unwrap();
    let first = fixture.page(&info);
    assert_eq!(first.result.total_matches, 500);
    assert!(first.result.error.is_none());
    assert!(!first.finished);
    let previous_ids: Vec<_> = first.file_groups[0]
        .matches
        .iter()
        .map(|row| row.id.clone())
        .collect();
    let controller = fixture
        .state
        .lock()
        .unwrap()
        .workspace
        .as_ref()
        .unwrap()
        .search
        .as_ref()
        .unwrap()
        .clone();

    let guarded = controller.clone();
    let (completed, completion) = mpsc::channel();
    let watchdog = std::thread::spawn(move || {
        if completion.recv_timeout(Duration::from_secs(5)).is_err() {
            guarded.cancel();
        }
    });
    let result = fixture
        .state
        .search_page(fixture.session(&info), Arc::new(|_| {}));
    let _ = completed.send(());
    watchdog.join().unwrap();
    let result = result.unwrap();
    let error = result
        .result
        .error
        .as_ref()
        .expect("native stack error, not watchdog cancellation");
    assert_eq!(error.code, "workspaceSearchRegex");
    assert_eq!(error.detail, "U_REGEX_STACK_OVERFLOW");
    assert!(controller.is_cancelled());
    assert_eq!(result.result.total_matches, 500);
    assert_eq!(
        result.file_groups[0]
            .matches
            .iter()
            .map(|row| row.id.clone())
            .collect::<Vec<_>>(),
        previous_ids
    );

    // Even after the offending content is fixed, the cancelled generation
    // must not resume its previously captured file continuation.
    fs::write(
        fixture.folder.path().join("file.txt"),
        vec!["AB"; 600].join("\n"),
    )
    .unwrap();
    let next = fixture.page(&info);
    assert_eq!(next.result.total_matches, 500);
    assert_eq!(
        next.file_groups[0]
            .matches
            .iter()
            .map(|row| row.id.clone())
            .collect::<Vec<_>>(),
        previous_ids
    );
    assert_eq!(
        next.result.error.as_ref().unwrap().code,
        "workspaceSearchRegex"
    );
}

#[test]
fn search_review_unknown_ids_and_extra_path_fields_never_grant_read_access() {
    let fixture = Fixture::new("needle");
    let info = fixture
        .state
        .start_search(fixture.request("needle"))
        .unwrap();
    let result = fixture.page(&info);
    let documents = FileSessions::default();
    for id in [
        "",
        "unknown",
        result.file_groups[0].id.as_str(),
        result.file_groups[0].path.as_str(),
        "../file.txt",
    ] {
        assert_eq!(
            fixture
                .state
                .open_search_result(&documents, fixture.open(&info, id))
                .err()
                .unwrap()
                .code,
            "workspaceSearchUnavailable"
        );
    }
    assert!(documents.0.lock().unwrap().is_empty());
    assert!(serde_json::from_value::<SearchOpenRequest>(serde_json::json!({
        "workspaceId": fixture.workspace_id, "searchId": info.search_id,
        "matchId": result.file_groups[0].matches[0].id, "path": fixture.folder.path().join("file.txt"),
    })).is_err());
    assert!(serde_json::from_value::<SearchSessionRequest>(serde_json::json!({
        "workspaceId": fixture.workspace_id, "searchId": info.search_id, "directoryId": fixture.directory_id,
    })).is_err());
}

#[cfg(unix)]
#[test]
fn search_review_retained_match_does_not_open_a_replaced_parent_or_root() {
    let parent = tempfile::tempdir().unwrap();
    let root_path = parent.path().join("root");
    fs::create_dir_all(root_path.join("child")).unwrap();
    fs::write(root_path.join("child/file.txt"), "needle").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, &root_path);
    let mut request = SearchRequest::fixture("needle");
    request.workspace_id = root.id.clone();
    request.directory_id = root.root_id;
    let info = state.start_search(request).unwrap();
    let result = state
        .search_page(
            SearchSessionRequest {
                workspace_id: root.id.clone(),
                search_id: info.search_id.clone(),
            },
            Arc::new(|_| {}),
        )
        .unwrap();
    let request = SearchOpenRequest {
        workspace_id: root.id,
        search_id: info.search_id,
        match_id: result.file_groups[0].matches[0].id.clone(),
    };
    let documents = FileSessions::default();
    fs::rename(root_path.join("child"), root_path.join("old-child")).unwrap();
    fs::create_dir(root_path.join("child")).unwrap();
    fs::write(root_path.join("child/file.txt"), "replacement").unwrap();
    assert_eq!(
        state
            .open_search_result(&documents, request.clone())
            .err()
            .unwrap()
            .code,
        "workspaceChanged"
    );
    fs::rename(&root_path, parent.path().join("old-root")).unwrap();
    fs::create_dir_all(root_path.join("child")).unwrap();
    fs::write(root_path.join("child/file.txt"), "new root").unwrap();
    assert_eq!(
        state
            .open_search_result(&documents, request)
            .err()
            .unwrap()
            .code,
        "workspaceChanged"
    );
    assert!(documents.0.lock().unwrap().is_empty());
}
