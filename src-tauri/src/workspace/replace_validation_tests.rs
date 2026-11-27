use super::{
    replace_models::{
        ReplacePreviewInfo, ReplacePreviewRequest, ReplacePreviewSession, ReplacePreviewUpdate,
    },
    search_models::SearchRequest,
    tests::select,
    WorkspaceSessions,
};
use std::fs;

struct Fixture {
    owner: tempfile::TempDir,
    state: WorkspaceSessions,
    root: super::session::WorkspaceInfo,
}
impl Fixture {
    fn new() -> Self {
        let owner = tempfile::tempdir().unwrap();
        fs::create_dir(owner.path().join("workspace")).unwrap();
        let state = WorkspaceSessions::default();
        let root = select(&state, &owner.path().join("workspace"));
        Self { owner, state, root }
    }
    fn path(&self, name: &str) -> std::path::PathBuf {
        self.owner.path().join("workspace").join(name)
    }
    fn write(&self, name: &str, bytes: impl AsRef<[u8]>) {
        let path = self.path(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }
    fn request(&self, replacement: &str) -> ReplacePreviewRequest {
        let mut search = SearchRequest::fixture("hit");
        search.workspace_id = self.root.id.clone();
        search.directory_id = self.root.root_id.clone();
        ReplacePreviewRequest {
            search,
            replacement: replacement.into(),
        }
    }
    fn session(&self, info: &ReplacePreviewInfo) -> ReplacePreviewSession {
        ReplacePreviewSession {
            workspace_id: info.workspace_id.clone(),
            preview_id: info.preview_id.clone(),
        }
    }
    fn start(&self, replacement: &str) -> ReplacePreviewInfo {
        self.state
            .start_replace_preview(self.request(replacement))
            .unwrap()
    }
    fn complete(&self, info: &ReplacePreviewInfo) -> ReplacePreviewUpdate {
        loop {
            let update = self.state.replace_preview_page(self.session(info)).unwrap();
            if update.finished {
                return update;
            }
        }
    }
    fn checked(
        &self,
        info: &ReplacePreviewInfo,
    ) -> super::replace_models::ReplacePreviewValidation {
        self.state
            .validate_replace_preview(self.session(info))
            .unwrap()
    }
}

#[test]
fn validation_uses_exact_original_encoded_bytes_and_never_writes_or_adds_files() {
    let fixture = Fixture::new();
    let bytes = [0xff, 0xfe, b'h', 0, b'i', 0, b't', 0, 13, 0, 10, 0];
    fixture.write("file.txt", bytes);
    let info = fixture.start("done");
    let update = fixture.complete(&info);
    let checked = fixture.checked(&info);
    assert_eq!(checked.workspace_id, info.workspace_id);
    assert_eq!(checked.preview_id, info.preview_id);
    assert_eq!(checked.total_matches, update.total_matches);
    assert_eq!((checked.file_count, checked.verified_files), (1, 1));
    assert_eq!(fs::read(fixture.path("file.txt")).unwrap(), bytes);
    assert_eq!(fs::read_dir(fixture.path("")).unwrap().count(), 1);
    // Digests and native names/identities remain private, never in IPC results.
    let value = serde_json::to_value(checked).unwrap();
    assert_eq!(value.as_object().unwrap().len(), 5);
    assert!(!value.to_string().contains("sha256"));
}

#[test]
fn validation_rejects_same_decoded_text_after_a_bom_or_encoding_change() {
    let fixture = Fixture::new();
    fixture.write("file.txt", b"\xef\xbb\xbfhit");
    let info = fixture.start("done");
    fixture.complete(&info);
    fixture.write("file.txt", b"hit");
    let error = fixture
        .state
        .validate_replace_preview(fixture.session(&info))
        .unwrap_err();
    assert_eq!(error.code, "workspaceReplaceChanged");
    assert_eq!(error.detail, "file.txt");
    assert_eq!(fs::read(fixture.path("file.txt")).unwrap(), b"hit");
}

#[test]
fn same_size_content_with_restored_modified_time_cannot_pass_its_original_digest() {
    let fixture = Fixture::new();
    fixture.write("file.txt", b"hit old");
    let modified = fs::metadata(fixture.path("file.txt"))
        .unwrap()
        .modified()
        .unwrap();
    let info = fixture.start("done");
    fixture.complete(&info);
    fixture.write("file.txt", b"hit new");
    fs::File::options()
        .write(true)
        .open(fixture.path("file.txt"))
        .unwrap()
        .set_modified(modified)
        .unwrap();
    assert_eq!(
        fixture
            .state
            .validate_replace_preview(fixture.session(&info))
            .unwrap_err()
            .code,
        "workspaceReplaceChanged"
    );
    assert_eq!(fs::read(fixture.path("file.txt")).unwrap(), b"hit new");
}

#[test]
fn a_replaced_file_with_identical_bytes_is_not_the_confirmed_native_node() {
    let fixture = Fixture::new();
    fixture.write("file.txt", b"hit");
    let info = fixture.start("done");
    fixture.complete(&info);
    fs::write(fixture.owner.path().join("replacement.txt"), b"hit").unwrap();
    fs::rename(
        fixture.owner.path().join("replacement.txt"),
        fixture.path("file.txt"),
    )
    .unwrap();
    assert_eq!(
        fixture
            .state
            .validate_replace_preview(fixture.session(&info))
            .unwrap_err()
            .code,
        "workspaceReplaceChanged"
    );
}

#[test]
fn replaced_parent_with_identical_child_bytes_cannot_reuse_the_plan() {
    let fixture = Fixture::new();
    fixture.write("sub/file.txt", b"hit");
    let info = fixture.start("done");
    fixture.complete(&info);
    fs::rename(fixture.path("sub"), fixture.owner.path().join("old-sub")).unwrap();
    fixture.write("sub/file.txt", b"hit");
    let error = fixture
        .state
        .validate_replace_preview(fixture.session(&info))
        .unwrap_err();
    assert_eq!(error.code, "workspaceReplaceChanged");
    assert_eq!(
        error.detail,
        std::path::Path::new("sub")
            .join("file.txt")
            .to_string_lossy()
    );
}

#[test]
fn replacing_selected_root_during_validation_does_not_touch_either_tree() {
    let fixture = Fixture::new();
    fixture.write("file.txt", b"hit old");
    let info = fixture.start("done");
    fixture.complete(&info);
    let error = fixture
        .state
        .validate_replace_preview_before_file(fixture.session(&info), |_| {
            fs::rename(fixture.path(""), fixture.owner.path().join("old-root")).unwrap();
            fixture.write("file.txt", b"hit new");
        })
        .unwrap_err();
    assert_eq!(error.code, "workspaceReplaceChanged");
    assert_eq!(fs::read(fixture.path("file.txt")).unwrap(), b"hit new");
    assert_eq!(
        fs::read(fixture.owner.path().join("old-root/file.txt")).unwrap(),
        b"hit old"
    );
}

#[test]
fn newly_matching_candidates_do_not_expand_the_confirmed_file_list() {
    let fixture = Fixture::new();
    fixture.write("matched.txt", b"hit hit");
    fixture.write("unmatched.txt", b"other");
    let info = fixture.start("done");
    let update = fixture.complete(&info);
    fixture.write("unmatched.txt", b"hit hit hit");
    fixture.write("new.txt", b"hit");
    let checked = fixture.checked(&info);
    assert_eq!(
        (
            checked.file_count,
            checked.verified_files,
            checked.total_matches
        ),
        (1, 1, 2)
    );
    assert_eq!(fixture.complete(&info).files[0].id, update.files[0].id);
    assert_eq!(
        fs::read(fixture.path("unmatched.txt")).unwrap(),
        b"hit hit hit"
    );
}

#[test]
fn identical_replacement_matches_are_still_required_to_be_current() {
    let fixture = Fixture::new();
    fixture.write("file.txt", b"hit");
    let info = fixture.start("hit");
    assert!(!fixture.complete(&info).files[0].changed);
    assert_eq!(fixture.checked(&info).verified_files, 1);
    fixture.write("file.txt", b"new");
    assert_eq!(
        fixture
            .state
            .validate_replace_preview(fixture.session(&info))
            .unwrap_err()
            .code,
        "workspaceReplaceChanged"
    );
}

#[test]
fn incomplete_cancelled_and_failed_previews_cannot_validate() {
    let fixture = Fixture::new();
    for index in 0..101 {
        fixture.write(&format!("file{index}.txt"), b"hit");
    }
    let info = fixture.start("done");
    assert!(
        !fixture
            .state
            .replace_preview_page(fixture.session(&info))
            .unwrap()
            .finished
    );
    assert_eq!(
        fixture
            .state
            .validate_replace_preview(fixture.session(&info))
            .unwrap_err()
            .code,
        "workspaceReplaceUnavailable"
    );
    fixture.complete(&info);
    fixture
        .state
        .cancel_replace_preview(fixture.session(&info))
        .unwrap();
    assert_eq!(
        fixture
            .state
            .validate_replace_preview(fixture.session(&info))
            .unwrap_err()
            .code,
        "workspaceReplaceUnavailable"
    );
    let mut request = fixture.request(&"x".repeat(640_000));
    request.search.query = "(?:)".into();
    request.search.is_regex = true;
    let failed = fixture.state.start_replace_preview(request).unwrap();
    // 4 zero-width matches in a three-character file do not exceed 64 MiB;
    // use an actual 1000-character matching file to cause expansion failure.
    fixture.write("file0.txt", "hit".repeat(1000));
    assert!(fixture.complete(&failed).error.is_some());
    assert_eq!(
        fixture
            .state
            .validate_replace_preview(fixture.session(&failed))
            .unwrap_err()
            .code,
        "workspaceReplaceUnavailable"
    );
}

#[test]
fn cancelling_inside_validation_needs_no_workspace_or_page_lock() {
    let fixture = Fixture::new();
    fixture.write("file.txt", b"hit");
    let info = fixture.start("done");
    fixture.complete(&info);
    let error = fixture
        .state
        .validate_replace_preview_before_file(fixture.session(&info), |_| {
            assert!(fixture
                .state
                .cancel_replace_preview(fixture.session(&info))
                .unwrap());
        })
        .unwrap_err();
    assert_eq!(error.code, "workspaceSearchCancelled");
    assert!(fixture.complete(&info).cancelled);
    assert_eq!(
        fixture
            .state
            .validate_replace_preview(fixture.session(&info))
            .unwrap_err()
            .code,
        "workspaceReplaceUnavailable"
    );
}

#[test]
fn closing_workspace_during_validation_rejects_the_retained_plan() {
    let fixture = Fixture::new();
    fixture.write("file.txt", b"hit");
    let info = fixture.start("done");
    fixture.complete(&info);
    let error = fixture
        .state
        .validate_replace_preview_before_file(fixture.session(&info), |_| {
            fixture.state.close(&fixture.root.id).unwrap();
        })
        .unwrap_err();
    assert_eq!(error.code, "workspaceSearchCancelled");
    assert_eq!(fs::read(fixture.path("file.txt")).unwrap(), b"hit");
}

#[test]
fn a_new_preview_cancels_old_validation_and_retains_its_own_ids() {
    let fixture = Fixture::new();
    fixture.write("file.txt", b"hit");
    let old = fixture.start("old");
    fixture.complete(&old);
    let mut next = None;
    let error = fixture
        .state
        .validate_replace_preview_before_file(fixture.session(&old), |_| {
            next = Some(fixture.start("new"));
        })
        .unwrap_err();
    assert_eq!(error.code, "workspaceSearchCancelled");
    let next = next.unwrap();
    fixture.complete(&next);
    assert_eq!(fixture.checked(&next).preview_id, next.preview_id);
}

#[test]
fn validation_covers_all_pages_and_can_be_repeated_without_recounting() {
    let fixture = Fixture::new();
    for index in 0..205 {
        fixture.write(&format!("file{index}.txt"), b"hit hit");
    }
    let info = fixture.start("done");
    let update = fixture.complete(&info);
    for _ in 0..2 {
        let checked = fixture.checked(&info);
        assert_eq!(
            (
                checked.file_count,
                checked.verified_files,
                checked.total_matches
            ),
            (205, 205, 410)
        );
    }
    assert_eq!(
        fixture
            .complete(&info)
            .files
            .iter()
            .map(|file| &file.id)
            .collect::<Vec<_>>(),
        update.files.iter().map(|file| &file.id).collect::<Vec<_>>()
    );
}

#[test]
fn failed_validation_is_terminal_even_if_bytes_are_restored_later() {
    let fixture = Fixture::new();
    fixture.write("file.txt", b"hit");
    let info = fixture.start("done");
    fixture.complete(&info);
    fixture.write("file.txt", b"new");
    assert_eq!(
        fixture
            .state
            .validate_replace_preview(fixture.session(&info))
            .unwrap_err()
            .code,
        "workspaceReplaceChanged"
    );
    fixture.write("file.txt", b"hit");
    assert_eq!(
        fixture
            .state
            .validate_replace_preview(fixture.session(&info))
            .unwrap_err()
            .code,
        "workspaceReplaceUnavailable"
    );
    let update = fixture.complete(&info);
    assert_eq!(update.error.unwrap().code, "workspaceReplaceChanged");
    assert!(!update.cancelled);
}

#[test]
fn changed_or_removed_files_between_scan_pages_are_detected_after_scan_completes() {
    let fixture = Fixture::new();
    for index in 0..101 {
        fixture.write(&format!("file{index}.txt"), b"hit");
    }
    let info = fixture.start("done");
    let first = fixture
        .state
        .replace_preview_page(fixture.session(&info))
        .unwrap();
    let changed = &first.files[0];
    fixture.write(&changed.relative_path, b"new");
    fixture.complete(&info);
    assert_eq!(
        fixture
            .state
            .validate_replace_preview(fixture.session(&info))
            .unwrap_err()
            .code,
        "workspaceReplaceChanged"
    );
}

#[test]
fn validation_does_not_accept_overlapping_validation_or_client_paths() {
    let fixture = Fixture::new();
    fixture.write("file.txt", b"hit");
    let info = fixture.start("done");
    fixture.complete(&info);
    fixture
        .state
        .validate_replace_preview_before_file(fixture.session(&info), |_| {
            assert_eq!(
                fixture
                    .state
                    .validate_replace_preview(fixture.session(&info))
                    .unwrap_err()
                    .code,
                "workspaceSearchBusy"
            );
        })
        .unwrap();
    fixture.checked(&info);
    for extra in [
        "path",
        "files",
        "totalMatches",
        "originalSHA256",
        "directoryId",
    ] {
        let mut value =
            serde_json::json!({"workspaceId": info.workspace_id, "previewId": info.preview_id});
        value[extra] = serde_json::json!("forged");
        assert!(serde_json::from_value::<ReplacePreviewSession>(value).is_err());
    }
    let wrong = ReplacePreviewSession {
        workspace_id: fixture.root.id.clone(),
        preview_id: "unregistered".into(),
    };
    assert_eq!(
        fixture
            .state
            .validate_replace_preview(wrong)
            .unwrap_err()
            .code,
        "workspaceReplaceUnavailable"
    );
}

#[test]
fn zero_match_plan_validates_root_but_never_scans_for_new_matches() {
    let fixture = Fixture::new();
    fixture.write("file.txt", b"other");
    let info = fixture.start("done");
    fixture.complete(&info);
    fixture.write("new.txt", b"hit");
    let checked = fixture.checked(&info);
    assert_eq!(
        (
            checked.file_count,
            checked.verified_files,
            checked.total_matches
        ),
        (0, 0, 0)
    );
}

#[cfg(unix)]
#[test]
fn replacing_planned_file_with_a_link_cannot_read_an_outside_target() {
    let fixture = Fixture::new();
    fixture.write("file.txt", b"hit");
    let info = fixture.start("done");
    fixture.complete(&info);
    fs::write(fixture.owner.path().join("outside.txt"), b"outside").unwrap();
    fs::rename(
        fixture.path("file.txt"),
        fixture.owner.path().join("old.txt"),
    )
    .unwrap();
    std::os::unix::fs::symlink(
        fixture.owner.path().join("outside.txt"),
        fixture.path("file.txt"),
    )
    .unwrap();
    assert_eq!(
        fixture
            .state
            .validate_replace_preview(fixture.session(&info))
            .unwrap_err()
            .code,
        "workspaceReplaceChanged"
    );
    assert_eq!(
        fs::read(fixture.owner.path().join("outside.txt")).unwrap(),
        b"outside"
    );
}
