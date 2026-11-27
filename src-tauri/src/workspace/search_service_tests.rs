use super::{
    search_controller::SearchController,
    search_models::{
        SearchInfo, SearchOpenRequest, SearchRequest, SearchSessionRequest, SearchUpdate,
    },
    tests::{entries, select},
    WorkspaceSessions,
};
use crate::files::FileSessions;
use std::{
    fs,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

struct Fixture {
    folder: tempfile::TempDir,
    state: WorkspaceSessions,
    root: super::session::WorkspaceInfo,
}
impl Fixture {
    fn new() -> Self {
        let folder = tempfile::tempdir().unwrap();
        let state = WorkspaceSessions::default();
        let root = select(&state, folder.path());
        Self {
            folder,
            state,
            root,
        }
    }
    fn write(&self, name: &str, text: impl AsRef<[u8]>) {
        let path = self.folder.path().join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
    fn request(&self, query: &str) -> SearchRequest {
        let mut r = SearchRequest::fixture(query);
        r.workspace_id = self.root.id.clone();
        r.directory_id = self.root.root_id.clone();
        r
    }
    fn session(&self, info: &SearchInfo) -> SearchSessionRequest {
        SearchSessionRequest {
            workspace_id: self.root.id.clone(),
            search_id: info.search_id.clone(),
        }
    }
    fn page(&self, info: &SearchInfo) -> SearchUpdate {
        self.state
            .search_page(self.session(info), Arc::new(|_| {}))
            .unwrap()
    }
    fn controller(&self) -> Arc<SearchController> {
        self.state
            .lock()
            .unwrap()
            .workspace
            .as_ref()
            .unwrap()
            .search
            .as_ref()
            .unwrap()
            .clone()
    }
}

#[test]
fn search_service_pages_four_files_and_resumes_without_recounting_or_duplicate_rows() {
    let fixture = Fixture::new();
    let text = vec!["hit hit"; 600].join("\r\n");
    for name in ["file10.txt", "file2.txt", "file20.txt", "file3.txt"] {
        fixture.write(name, &text);
    }
    let info = fixture.state.start_search(fixture.request("hit")).unwrap();
    let mut last = fixture.page(&info);
    assert_eq!(last.scanned_files, 4);
    assert_eq!(last.result.total_matches, 1000);
    assert!(!last.finished);
    let ids: Vec<_> = last
        .file_groups
        .iter()
        .flat_map(|g| g.matches.iter().map(|m| m.id.clone()))
        .collect();
    for expected in [1000, 1500, 2000, 2400] {
        last = fixture.page(&info);
        assert_eq!(
            last.file_groups
                .iter()
                .map(|g| g.matches.len())
                .sum::<usize>(),
            expected
        );
    }
    assert!(last.finished);
    assert_eq!(last.scanned_files, 4);
    assert_eq!(last.result.total_matches, 4800);
    assert_eq!(last.result.file_count, 4);
    assert_eq!(
        last.file_groups
            .iter()
            .map(|g| g.file_name.as_str())
            .collect::<Vec<_>>(),
        ["file2.txt", "file3.txt", "file10.txt", "file20.txt"]
    );
    let mut all: Vec<_> = last
        .file_groups
        .iter()
        .flat_map(|g| g.matches.iter().map(|m| m.id.clone()))
        .collect();
    let before = all.len();
    all.sort();
    all.dedup();
    assert_eq!(all.len(), before);
    assert!(ids.iter().all(|id| all.contains(id)));
    for group in last.file_groups {
        assert_eq!(group.matches.first().unwrap().line_number, 1);
        assert_eq!(group.matches.last().unwrap().line_number, 600);
    }
}

#[test]
fn search_service_accepts_only_selected_registered_directory_and_does_not_need_expanded_children() {
    let fixture = Fixture::new();
    fixture.write("chosen/deep/file.txt", "needle");
    fixture.write("outside.txt", "needle");
    let chosen = entries(&fixture.state, &fixture.root)
        .into_iter()
        .find(|e| e.name == "chosen")
        .unwrap();
    let mut request = fixture.request("needle");
    request.directory_id = chosen.id;
    let info = fixture.state.start_search(request).unwrap();
    let result = fixture.page(&info);
    assert_eq!(result.result.file_count, 1);
    assert_eq!(
        result.file_groups[0].relative_path,
        Path::new("deep/file.txt").to_string_lossy()
    );
    let mut bad = fixture.request("needle");
    bad.directory_id = fixture.folder.path().to_string_lossy().into_owned();
    assert_eq!(
        fixture.state.start_search(bad).err().unwrap().code,
        "workspaceNode"
    );
}

#[test]
fn search_service_cancel_preserves_results_and_replacement_search_ignores_late_cancel() {
    let fixture = Fixture::new();
    fixture.write("many.txt", vec!["hit"; 1003].join("\n"));
    let first = fixture.state.start_search(fixture.request("hit")).unwrap();
    let page = fixture.page(&first);
    assert_eq!(page.file_groups[0].matches.len(), 500);
    assert!(fixture
        .state
        .cancel_search(fixture.session(&first))
        .unwrap());
    let frozen = fixture.page(&first);
    assert_eq!(frozen.file_groups[0].matches.len(), 500);
    assert!(!frozen.finished);
    let docs = FileSessions::default();
    assert!(fixture
        .state
        .open_search_result(
            &docs,
            SearchOpenRequest {
                workspace_id: fixture.root.id.clone(),
                search_id: first.search_id.clone(),
                match_id: page.file_groups[0].matches[0].id.clone()
            }
        )
        .is_ok());
    let second = fixture
        .state
        .start_search(fixture.request("absent"))
        .unwrap();
    assert!(!fixture
        .state
        .cancel_search(fixture.session(&first))
        .unwrap());
    assert!(!fixture.controller().is_cancelled());
    assert!(fixture.page(&second).finished);
    assert_eq!(
        fixture
            .state
            .search_page(fixture.session(&first), Arc::new(|_| {}))
            .err()
            .unwrap()
            .code,
        "workspaceSearchUnavailable"
    );
}

#[test]
fn search_service_closing_or_replacing_workspace_cancels_retained_controller() {
    let fixture = Fixture::new();
    fixture.write("a.txt", "needle");
    let info = fixture
        .state
        .start_search(fixture.request("needle"))
        .unwrap();
    let controller = fixture.controller();
    fixture.state.close(&fixture.root.id).unwrap();
    assert!(controller.is_cancelled());
    assert!(fixture
        .state
        .search_page(fixture.session(&info), Arc::new(|_| {}))
        .is_err());
    let root = select(&fixture.state, fixture.folder.path());
    let mut request = fixture.request("needle");
    request.workspace_id = root.id;
    request.directory_id = root.root_id;
    fixture.state.start_search(request).unwrap();
    let controller = fixture.controller();
    let other = tempfile::tempdir().unwrap();
    select(&fixture.state, other.path());
    assert!(controller.is_cancelled());
}

#[test]
fn search_service_keeps_two_hundred_skip_details_but_counts_all_skipped_files() {
    let fixture = Fixture::new();
    for n in 0..205 {
        fixture.write(&format!("binary{n}.png"), "needle");
    }
    fixture.write("good.txt", "needle");
    fixture.write("large.txt", vec![b'x'; 1_000_001]);
    let info = fixture
        .state
        .start_search(fixture.request("needle"))
        .unwrap();
    let result = fixture.page(&info);
    assert!(result.finished);
    assert_eq!(result.result.skipped_file_count, 206);
    assert_eq!(result.result.skipped_files.len(), 200);
    assert_eq!(result.result.total_matches, 1);
    assert_eq!(result.scanned_files, 207);
    assert!(result
        .result
        .skipped_files
        .iter()
        .all(|s| s.error.is_some()));
}

#[test]
fn search_service_open_requires_opaque_match_id_and_current_search_and_preserves_known_baseline() {
    let fixture = Fixture::new();
    fixture.write("deep/file.txt", "needle");
    let info = fixture
        .state
        .start_search(fixture.request("needle"))
        .unwrap();
    let result = fixture.page(&info);
    let row = &result.file_groups[0].matches[0];
    let docs = FileSessions::default();
    let request = SearchOpenRequest {
        workspace_id: fixture.root.id.clone(),
        search_id: info.search_id,
        match_id: row.id.clone(),
    };
    let mut forged = request.clone();
    forged.match_id = result.file_groups[0].path.clone();
    assert_eq!(
        fixture
            .state
            .open_search_result(&docs, forged)
            .err()
            .unwrap()
            .code,
        "workspaceSearchUnavailable"
    );
    assert!(docs.0.lock().unwrap().is_empty());
    let a = fixture
        .state
        .open_search_result(&docs, request.clone())
        .unwrap();
    let baseline = docs.0.lock().unwrap()[&a.id].saved_text.clone();
    fixture.write("deep/file.txt", "changed needle");
    let b = fixture
        .state
        .open_search_result(&docs, request.clone())
        .unwrap();
    assert_eq!(a.id, b.id);
    assert_eq!(b.text, "changed needle");
    assert!(Arc::ptr_eq(
        &baseline,
        &docs.0.lock().unwrap()[&a.id].saved_text
    ));
    fixture
        .state
        .start_search(fixture.request("changed"))
        .unwrap();
    assert_eq!(
        fixture
            .state
            .open_search_result(&docs, request)
            .err()
            .unwrap()
            .code,
        "workspaceSearchUnavailable"
    );
}

#[test]
fn search_service_rechecks_content_and_search_identity_before_registering_navigation() {
    let fixture = Fixture::new();
    fixture.write("file.txt", "needle");
    let info = fixture
        .state
        .start_search(fixture.request("needle"))
        .unwrap();
    let result = fixture.page(&info);
    let docs = FileSessions::default();
    let request = SearchOpenRequest {
        workspace_id: fixture.root.id.clone(),
        search_id: info.search_id,
        match_id: result.file_groups[0].matches[0].id.clone(),
    };
    assert_eq!(
        fixture
            .state
            .open_search_before_register(&docs, request.clone(), || fixture
                .write("file.txt", "changed"))
            .err()
            .unwrap()
            .code,
        "workspaceChanged"
    );
    assert!(docs.0.lock().unwrap().is_empty());
    assert_eq!(
        fixture
            .state
            .open_search_before_register(&docs, request, || {
                fixture
                    .state
                    .start_search(fixture.request("changed"))
                    .unwrap();
            })
            .err()
            .unwrap()
            .code,
        "workspaceSearchUnavailable"
    );
    assert!(docs.0.lock().unwrap().is_empty());
}

#[test]
fn search_service_streamed_results_can_open_while_page_is_running_and_cancel_stops_page() {
    let fixture = Fixture::new();
    fixture.write("file.txt", vec!["needle"; 1003].join("\n"));
    let info = fixture
        .state
        .start_search(fixture.request("needle"))
        .unwrap();
    let controller = fixture.controller();
    let observed = Arc::new(Mutex::new(Vec::new()));
    let captured = observed.clone();
    let lookup = controller.clone();
    let result = fixture
        .state
        .search_page(
            fixture.session(&info),
            Arc::new(move |update| {
                if let Some(row) = update.file_groups.first().and_then(|g| g.matches.first()) {
                    captured
                        .lock()
                        .unwrap()
                        .push(lookup.result_node(&row.id).unwrap().relative);
                }
                lookup.cancel();
            }),
        )
        .unwrap();
    assert!(controller.is_cancelled());
    assert_eq!(observed.lock().unwrap().len(), 1);
    assert_eq!(result.result.total_matches, 500);
}

#[test]
fn search_icu_cancellation_interrupts_backtracking_inside_one_line() {
    let mut regex = super::search_regex::IcuRegex::compile("(A+)+B", true).unwrap();
    let cancel = Arc::new(AtomicBool::new(false));
    let signaller = cancel.clone();
    let clock = Instant::now();
    let thread = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(10));
        signaller.store(true, Ordering::Release);
    });
    let result = regex.find_all(&"A".repeat(50_000), &cancel);
    thread.join().unwrap();
    assert_eq!(result.err().unwrap().code, "workspaceSearchCancelled");
    assert!(clock.elapsed() < Duration::from_secs(5));
}

#[cfg(unix)]
#[test]
fn search_service_link_replacement_cannot_open_outside_file() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new();
    fixture.write("file.txt", "needle");
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("secret.txt"), "secret").unwrap();
    let info = fixture
        .state
        .start_search(fixture.request("needle"))
        .unwrap();
    let result = fixture.page(&info);
    let docs = FileSessions::default();
    let request = SearchOpenRequest {
        workspace_id: fixture.root.id.clone(),
        search_id: info.search_id,
        match_id: result.file_groups[0].matches[0].id.clone(),
    };
    fs::rename(
        fixture.folder.path().join("file.txt"),
        fixture.folder.path().join("old.txt"),
    )
    .unwrap();
    symlink(
        outside.path().join("secret.txt"),
        fixture.folder.path().join("file.txt"),
    )
    .unwrap();
    assert!(fixture.state.open_search_result(&docs, request).is_err());
    assert!(docs.0.lock().unwrap().is_empty());
}

#[cfg(target_os = "linux")]
#[test]
fn search_service_non_utf8_names_with_same_display_string_stay_distinct() {
    use std::{ffi::OsString, os::unix::ffi::OsStringExt};
    let fixture = Fixture::new();
    for byte in [0xff, 0xfe] {
        fs::write(
            fixture
                .folder
                .path()
                .join(OsString::from_vec(vec![byte, b'.', b't', b'x', b't'])),
            "needle",
        )
        .unwrap();
    }
    let info = fixture
        .state
        .start_search(fixture.request("needle"))
        .unwrap();
    let result = fixture.page(&info);
    assert_eq!(result.result.file_count, 2);
    assert_eq!(result.result.total_matches, 2);
    assert_ne!(result.file_groups[0].id, result.file_groups[1].id);
}
