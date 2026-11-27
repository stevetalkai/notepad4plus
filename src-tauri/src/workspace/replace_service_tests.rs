use super::{
    replace_models::{
        ReplacePreviewInfo, ReplacePreviewRequest, ReplacePreviewSession, ReplacePreviewUpdate,
    },
    search_models::{SearchMode, SearchRequest, SearchSessionRequest},
    tests::{entries, select},
    WorkspaceSessions,
};
use std::{fs, sync::Arc};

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
    fn write(&self, name: &str, bytes: impl AsRef<[u8]>) {
        let path = self.folder.path().join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }
    fn request(&self, query: &str, replacement: &str) -> ReplacePreviewRequest {
        let mut search = SearchRequest::fixture(query);
        search.workspace_id = self.root.id.clone();
        search.directory_id = self.root.root_id.clone();
        ReplacePreviewRequest {
            search,
            replacement: replacement.into(),
        }
    }
    fn session(&self, info: &ReplacePreviewInfo) -> ReplacePreviewSession {
        ReplacePreviewSession {
            workspace_id: self.root.id.clone(),
            preview_id: info.preview_id.clone(),
        }
    }
    fn page(&self, info: &ReplacePreviewInfo) -> ReplacePreviewUpdate {
        self.state.replace_preview_page(self.session(info)).unwrap()
    }
    fn complete(&self, info: &ReplacePreviewInfo) -> ReplacePreviewUpdate {
        for _ in 0..100 {
            let update = self.page(info);
            if update.finished {
                return update;
            }
        }
        panic!("preview did not finish");
    }
}

#[test]
fn replacement_preview_counts_all_matches_and_never_writes_original_bytes() {
    let fixture = Fixture::new();
    let text = vec!["hit hit"; 1003].join("\r\n");
    let mut bytes = vec![0xff, 0xfe];
    for unit in text.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    fixture.write("file.txt", &bytes);
    let info = fixture
        .state
        .start_replace_preview(fixture.request("hit", "$100\\temp"))
        .unwrap();
    let update = fixture.complete(&info);
    assert_eq!(update.total_matches, 2006);
    assert_eq!(update.file_count, 1);
    assert_eq!(update.files[0].match_count, 2006);
    assert!(update.files[0].changed);
    assert!(!update.cancelled);
    assert!(update.error.is_none());
    assert_eq!(
        fs::read(fixture.folder.path().join("file.txt")).unwrap(),
        bytes
    );
    assert_eq!(fs::read_dir(fixture.folder.path()).unwrap().count(), 1);
}

#[test]
fn preview_matches_multiline_and_zero_width_expressions_as_actual_replacement_would() {
    let fixture = Fixture::new();
    fixture.write("file.txt", "start\r\nend\r\n");
    let mut request = fixture.request("start\\r\\nend", "done");
    request.search.is_regex = true;
    let info = fixture.state.start_replace_preview(request).unwrap();
    assert_eq!(fixture.complete(&info).total_matches, 1);
    let mut request = fixture.request("^", "");
    request.search.is_regex = true;
    let info = fixture.state.start_replace_preview(request).unwrap();
    let update = fixture.complete(&info);
    assert_eq!(update.total_matches, 2);
    assert!(!update.files[0].changed);
    assert_eq!(
        fs::read_to_string(fixture.folder.path().join("file.txt")).unwrap(),
        "start\r\nend\r\n"
    );
}

#[test]
fn preview_pages_files_without_truncation_duplicates_or_recounting() {
    let fixture = Fixture::new();
    for n in 0..205 {
        fixture.write(&format!("file{n}.txt"), "hit hit");
    }
    let info = fixture
        .state
        .start_replace_preview(fixture.request("hit", "done"))
        .unwrap();
    let first = fixture.page(&info);
    assert_eq!(first.scanned_files, 100);
    assert_eq!(first.total_matches, 200);
    assert!(!first.finished);
    let second = fixture.page(&info);
    assert_eq!(second.scanned_files, 200);
    assert_eq!(second.total_matches, 400);
    let final_page = fixture.page(&info);
    assert!(final_page.finished);
    assert_eq!(final_page.file_count, 205);
    assert_eq!(final_page.total_matches, 410);
    let repeated = fixture.page(&info);
    assert_eq!(repeated.scanned_files, 205);
    assert_eq!(repeated.total_matches, 410);
    assert_eq!(
        repeated
            .files
            .iter()
            .map(|f| &f.id)
            .collect::<std::collections::HashSet<_>>()
            .len(),
        205
    );
    assert!(first
        .files
        .iter()
        .all(|a| repeated.files.iter().any(|b| a.id == b.id)));
    assert_eq!(repeated.files[0].file_name, "file0.txt");
    assert_eq!(repeated.files[2].file_name, "file2.txt");
}

#[test]
fn preview_reuses_scope_and_all_directory_filters_without_expanding_file_tree() {
    let fixture = Fixture::new();
    for name in [
        "chosen/deep/target.swift",
        "chosen/deep/ignored.swift",
        "chosen/target.txt",
        "outside.swift",
        "chosen/node_modules/target.swift",
    ] {
        fixture.write(name, "hit");
    }
    let node = entries(&fixture.state, &fixture.root)
        .into_iter()
        .find(|e| e.name == "chosen")
        .unwrap();
    let mut request = fixture.request("hit", "");
    request.search.directory_id = node.id;
    request.search.selected_extensions = vec!["swift".into()];
    request.search.glob_pattern = "deep/*.swift".into();
    request.search.file_name_keywords = "target".into();
    let info = fixture.state.start_replace_preview(request).unwrap();
    let update = fixture.complete(&info);
    assert_eq!(update.file_count, 1);
    assert_eq!(update.files[0].relative_path, "deep/target.swift");
    assert!(update.files[0].changed);
}

#[test]
fn invalid_replacement_preview_preserves_previous_valid_session() {
    let fixture = Fixture::new();
    fixture.write("file.txt", "hit");
    let info = fixture
        .state
        .start_replace_preview(fixture.request("hit", "done"))
        .unwrap();
    let original = fixture.complete(&info);
    let mut invalid = vec![
        fixture.request("[", "done"),
        fixture.request("hit", "done"),
        fixture.request("\u{85}\u{200b}", "done"),
        fixture.request("hit", "done"),
    ];
    invalid[0].search.is_regex = true;
    invalid[1].search.glob_pattern = "[".into();
    invalid[3].search.mode = SearchMode::MultiKeywordLine;
    for request in invalid {
        assert!(fixture.state.start_replace_preview(request).is_err());
        assert_eq!(fixture.page(&info).files[0].id, original.files[0].id);
    }
}

#[test]
fn forged_paths_ids_and_unknown_fields_cannot_authorize_preview() {
    let fixture = Fixture::new();
    let mut request = fixture.request("hit", "done");
    request.search.directory_id = fixture.folder.path().to_string_lossy().into_owned();
    assert_eq!(
        fixture
            .state
            .start_replace_preview(request)
            .unwrap_err()
            .code,
        "workspaceNode"
    );
    assert_eq!(
        fixture
            .state
            .replace_preview_page(ReplacePreviewSession {
                workspace_id: fixture.root.id.clone(),
                preview_id: "forged".into()
            })
            .unwrap_err()
            .code,
        "workspaceReplaceUnavailable"
    );
    let search = serde_json::json!({"workspaceId":"w","directoryId":"d","query":"hit","matchCase":false,"wholeWord":false,"isRegex":false,"mode":"standard","selectedExtensions":[],"globPattern":"","fileNameKeywords":"","includeHiddenFiles":false,"excludedDirectoryNames":[],"locale":"en-US"});
    assert!(serde_json::from_value::<ReplacePreviewRequest>(
        serde_json::json!({"search":search,"replacement":"done","path":"/etc/passwd"})
    )
    .is_err());
    assert!(serde_json::from_value::<ReplacePreviewSession>(
        serde_json::json!({"workspaceId":"w","previewId":"p","maxFiles":1})
    )
    .is_err());
}

#[test]
fn cancel_preserves_partial_counts_and_never_resumes_or_cancels_newer_preview() {
    let fixture = Fixture::new();
    for n in 0..120 {
        fixture.write(&format!("file{n}.txt"), "hit");
    }
    let first = fixture
        .state
        .start_replace_preview(fixture.request("hit", "done"))
        .unwrap();
    assert_eq!(fixture.page(&first).total_matches, 100);
    assert!(fixture
        .state
        .cancel_replace_preview(fixture.session(&first))
        .unwrap());
    let cancelled = fixture.page(&first);
    assert!(cancelled.finished && cancelled.cancelled);
    assert_eq!(cancelled.total_matches, 100);
    assert_eq!(fixture.page(&first).total_matches, 100);
    let second = fixture
        .state
        .start_replace_preview(fixture.request("hit", "done"))
        .unwrap();
    assert!(!fixture
        .state
        .cancel_replace_preview(fixture.session(&first))
        .unwrap());
    assert_eq!(fixture.complete(&second).total_matches, 120);
}

#[test]
fn ordinary_search_and_preview_have_independent_lifetimes() {
    let fixture = Fixture::new();
    fixture.write("file.txt", "hit");
    let search = fixture
        .state
        .start_search(fixture.request("hit", "done").search)
        .unwrap();
    let preview = fixture
        .state
        .start_replace_preview(fixture.request("hit", "done"))
        .unwrap();
    fixture.complete(&preview);
    fixture
        .state
        .cancel_replace_preview(fixture.session(&preview))
        .unwrap();
    let update = fixture
        .state
        .search_page(
            SearchSessionRequest {
                workspace_id: fixture.root.id.clone(),
                search_id: search.search_id,
            },
            Arc::new(|_| {}),
        )
        .unwrap();
    assert!(update.finished);
    assert_eq!(update.result.total_matches, 1);
}

#[test]
fn workspace_close_releases_preview_and_late_pages_are_rejected() {
    let fixture = Fixture::new();
    fixture.write("file.txt", "hit");
    let info = fixture
        .state
        .start_replace_preview(fixture.request("hit", "done"))
        .unwrap();
    let retained = fixture
        .state
        .lock()
        .unwrap()
        .workspace
        .as_ref()
        .unwrap()
        .replace_preview
        .as_ref()
        .unwrap()
        .clone();
    fixture.state.close(&fixture.root.id).unwrap();
    assert!(retained.page().unwrap().cancelled);
    assert_eq!(
        fixture
            .state
            .replace_preview_page(fixture.session(&info))
            .unwrap_err()
            .code,
        "workspaceReplaceUnavailable"
    );
}

#[test]
fn preview_tracks_all_skips_but_bounds_detail_list_and_accepts_exact_one_megabyte() {
    let fixture = Fixture::new();
    for n in 0..205 {
        fixture.write(&format!("image{n}.png"), "hit");
    }
    fixture.write("too-large.txt", vec![b'x'; 1_000_001]);
    let mut exact = b"hit".to_vec();
    exact.resize(1_000_000, b' ');
    fixture.write("exact.txt", exact);
    let info = fixture
        .state
        .start_replace_preview(fixture.request("hit", "done"))
        .unwrap();
    let update = fixture.complete(&info);
    assert_eq!(update.skipped_file_count, 206);
    assert_eq!(update.skipped_files.len(), 200);
    assert_eq!(update.total_matches, 1);
    assert_eq!(
        fs::metadata(fixture.folder.path().join("exact.txt"))
            .unwrap()
            .len(),
        1_000_000
    );
}

#[test]
fn template_output_limit_terminates_preview_without_changing_file() {
    let fixture = Fixture::new();
    fixture.write("file.txt", "hit hit");
    let info = fixture
        .state
        .start_replace_preview(fixture.request("hit", &"x".repeat(34 * 1024 * 1024)))
        .unwrap();
    let update = fixture.page(&info);
    assert!(update.finished);
    assert_eq!(update.error.unwrap().code, "workspaceReplaceOutputTooLarge");
    assert_eq!(
        fs::read_to_string(fixture.folder.path().join("file.txt")).unwrap(),
        "hit hit"
    );
}

#[cfg(unix)]
#[test]
fn symlink_is_skipped_without_reading_target_or_creating_backup() {
    let fixture = Fixture::new();
    let other = tempfile::tempdir().unwrap();
    fs::write(other.path().join("secret.txt"), "hit").unwrap();
    std::os::unix::fs::symlink(
        other.path().join("secret.txt"),
        fixture.folder.path().join("link.txt"),
    )
    .unwrap();
    let info = fixture
        .state
        .start_replace_preview(fixture.request("hit", "done"))
        .unwrap();
    let update = fixture.complete(&info);
    assert_eq!(update.file_count, 0);
    assert_eq!(update.skipped_file_count, 1);
    assert_eq!(
        fs::read_to_string(other.path().join("secret.txt")).unwrap(),
        "hit"
    );
}

#[cfg(unix)]
#[test]
fn replaced_scope_ends_preview_and_cannot_scan_replacement_directory() {
    let fixture = Fixture::new();
    fixture.write("chosen/file.txt", "hit");
    let chosen = entries(&fixture.state, &fixture.root)
        .into_iter()
        .find(|e| e.name == "chosen")
        .unwrap();
    let mut request = fixture.request("hit", "done");
    request.search.directory_id = chosen.id;
    let info = fixture.state.start_replace_preview(request).unwrap();
    fs::rename(
        fixture.folder.path().join("chosen"),
        fixture.folder.path().join("old"),
    )
    .unwrap();
    fixture.write("chosen/new.txt", "hit");
    let update = fixture.page(&info);
    assert!(update.finished);
    assert_eq!(update.error.unwrap().code, "workspaceChanged");
    assert_eq!(update.file_count, 0);
}

#[test]
fn cancellation_interrupts_full_text_regex_backtracking_without_partial_file_summary() {
    let fixture = Fixture::new();
    fixture.write("file.txt", "A".repeat(50_000));
    let mut request = fixture.request("(A+)+B", "done");
    request.search.is_regex = true;
    let info = fixture.state.start_replace_preview(request).unwrap();
    let retained = fixture
        .state
        .lock()
        .unwrap()
        .workspace
        .as_ref()
        .unwrap()
        .replace_preview
        .as_ref()
        .unwrap()
        .clone();
    let canceller = retained.clone();
    let clock = std::time::Instant::now();
    let thread = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(10));
        canceller.cancel();
    });
    let update = fixture.page(&info);
    thread.join().unwrap();
    assert!(update.finished && update.cancelled);
    assert_eq!(update.file_count, 0);
    assert!(update.error.is_none());
    assert!(clock.elapsed() < std::time::Duration::from_secs(5));
    assert_eq!(
        fs::metadata(fixture.folder.path().join("file.txt"))
            .unwrap()
            .len(),
        50_000
    );
}

#[test]
fn query_trim_keeps_bom_and_input_replacement_whitespace_is_preserved() {
    let fixture = Fixture::new();
    fixture.write("file.txt", "x\u{feff}y");
    let info = fixture
        .state
        .start_replace_preview(fixture.request("\u{85}\u{200b}\u{feff}\u{200b}", " \r\n "))
        .unwrap();
    assert_eq!(info.query, "\u{feff}");
    assert_eq!(info.replacement, " \r\n ");
    let update = fixture.complete(&info);
    assert_eq!(update.total_matches, 1);
    assert!(update.files[0].changed);
    assert_eq!(
        fs::read_to_string(fixture.folder.path().join("file.txt")).unwrap(),
        "x\u{feff}y"
    );
}
