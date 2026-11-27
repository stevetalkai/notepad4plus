use super::*;
use crate::files::{FileSessions, MAX_FILE_BYTES};
use std::fs;

struct Fixture {
    folder: tempfile::TempDir,
    state: WorkspaceSessions,
    root: super::super::session::WorkspaceInfo,
    request: ComparisonRequest,
}

impl Fixture {
    fn new(left: &[u8], right: &[u8]) -> Self {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("left.txt"), left).unwrap();
        fs::write(folder.path().join("right.txt"), right).unwrap();
        let state = WorkspaceSessions::default();
        let root = state
            .select(state.begin_pick().unwrap(), folder.path())
            .unwrap();
        let page = state
            .list_directory(&root.id, &root.root_id, 200, None)
            .unwrap();
        let id = |name| {
            page.entries
                .iter()
                .find(|entry| entry.name == name)
                .unwrap()
                .id
                .clone()
        };
        let request = ComparisonRequest {
            workspace_id: root.id.clone(),
            baseline_node_id: id("left.txt"),
            node_id: id("right.txt"),
        };
        Self {
            folder,
            state,
            root,
            request,
        }
    }

    fn preview(&self) -> Result<ComparisonPreview, FileError> {
        self.state.preview_comparison(&self.request)
    }

    fn path(&self, side: &str) -> std::path::PathBuf {
        self.folder.path().join(format!("{side}.txt"))
    }
}

#[test]
fn pair_returns_ordered_disk_snapshots_preserving_mixed_newlines_bom_encoding_and_raw_versions() {
    let left = "\u{feff}第一行\r\n第二行\n末行\r".as_bytes();
    let right = [0xff, 0xfe, b'A', 0, 0x2d, 0x4e, 13, 0, 10, 0];
    let fixture = Fixture::new(left, &right);
    let result = fixture.preview().unwrap();
    assert_eq!(result.workspace_id, fixture.root.id);
    assert_eq!(result.baseline_node_id, fixture.request.baseline_node_id);
    assert_eq!(result.node_id, fixture.request.node_id);
    assert_eq!(result.left.name, "left.txt");
    assert_eq!(result.right.name, "right.txt");
    assert_eq!(
        result.left.path,
        fixture
            .path("left")
            .canonicalize()
            .unwrap()
            .to_string_lossy()
    );
    assert_eq!(result.left.text, "第一行\r\n第二行\n末行\r");
    assert_eq!(result.left.encoding, "utf-8");
    assert!(result.left.bom);
    assert_eq!(result.right.text, "A中\r\n");
    assert_eq!(result.right.encoding, "utf-16le");
    assert!(result.right.bom);
    assert_eq!(result.left.version, version(left));
    assert_eq!(result.right.version, version(&right));
    let json = serde_json::to_value(result).unwrap();
    assert!(json["left"].get("id").is_none());
    assert!(json["right"].get("id").is_none());
    assert_eq!(json["baselineNodeId"], fixture.request.baseline_node_id);
}

#[test]
fn identical_contents_and_empty_files_are_allowed_when_nodes_are_distinct() {
    for bytes in [b"".as_slice(), b"same body".as_slice()] {
        let fixture = Fixture::new(bytes, bytes);
        let result = fixture.preview().unwrap();
        assert_eq!(result.left.text, result.right.text);
        assert_eq!(result.left.version, result.right.version);
        assert_ne!(result.baseline_node_id, result.node_id);
    }
}

#[test]
fn preview_does_not_register_documents_or_change_existing_saved_baselines_recent_or_recovery() {
    let fixture = Fixture::new(b"saved left", b"saved right");
    let documents = FileSessions::default();
    let opened = fixture
        .state
        .open_file(
            &documents,
            &fixture.root.id,
            &fixture.request.baseline_node_id,
        )
        .unwrap();
    let record = documents.0.lock().unwrap().get(&opened.id).unwrap().clone();
    let records_before = serde_json::to_value(fixture.state.list_records().unwrap()).unwrap();
    let workspace_file_count = fs::read_dir(fixture.folder.path()).unwrap().count();
    fs::write(fixture.path("left"), "new disk left").unwrap();
    let result = fixture.preview().unwrap();
    assert_eq!(result.left.text, "new disk left");
    let registered = documents.0.lock().unwrap();
    assert_eq!(registered.len(), 1);
    let after = registered.get(&opened.id).unwrap();
    assert_eq!(after.path, record.path);
    assert_eq!(after.version, record.version);
    assert_eq!(after.encoding, record.encoding);
    assert_eq!(after.saved_text, record.saved_text);
    assert_eq!(
        serde_json::to_value(fixture.state.list_records().unwrap()).unwrap(),
        records_before
    );
    assert_eq!(
        fs::read_dir(fixture.folder.path()).unwrap().count(),
        workspace_file_count
    );
}

#[test]
fn request_accepts_only_three_opaque_ids_in_camel_case_and_rejects_same_node() {
    let input = serde_json::json!({"workspaceId":"root","baselineNodeId":"left","nodeId":"right"});
    let request: ComparisonRequest = serde_json::from_value(input.clone()).unwrap();
    assert_eq!(request.baseline_node_id, "left");
    for field in ["path", "baselinePath", "documentId", "encoding", "version"] {
        let mut extra = input.clone();
        extra[field] = serde_json::json!("untrusted");
        assert!(serde_json::from_value::<ComparisonRequest>(extra).is_err());
    }
    let mut missing = input;
    missing.as_object_mut().unwrap().remove("baselineNodeId");
    assert!(serde_json::from_value::<ComparisonRequest>(missing).is_err());
    let mut fixture = Fixture::new(b"left", b"right");
    fixture.request.node_id = fixture.request.baseline_node_id.clone();
    assert_eq!(fixture.preview().unwrap_err().code, "workspaceNode");
}

#[test]
fn unknown_root_unknown_node_and_directory_ids_are_rejected() {
    for kind in ["root", "left", "right", "directory"] {
        let mut fixture = Fixture::new(b"left", b"right");
        match kind {
            "root" => fixture.request.workspace_id = "unselected-root".into(),
            "left" => fixture.request.baseline_node_id = "unregistered-file".into(),
            "right" => fixture.request.node_id = "unregistered-file".into(),
            _ => fixture.request.node_id = fixture.root.root_id.clone(),
        }
        assert_eq!(
            fixture.preview().unwrap_err().code,
            if kind == "root" {
                "workspaceChanged"
            } else {
                "workspaceNode"
            }
        );
    }
}

#[test]
fn closing_or_switching_root_rejects_the_late_pair_without_registering_any_document() {
    for switch in [false, true] {
        let fixture = Fixture::new(b"left", b"right");
        let next = tempfile::tempdir().unwrap();
        let result = fixture
            .state
            .preview_comparison_before_result(&fixture.request, || {
                if switch {
                    fixture
                        .state
                        .select(fixture.state.begin_pick().unwrap(), next.path())
                        .unwrap();
                } else {
                    fixture.state.close(&fixture.root.id).unwrap();
                }
            });
        assert_eq!(
            result.unwrap_err().code,
            if switch {
                "workspaceChanged"
            } else {
                "workspaceMissing"
            }
        );
        assert_eq!(fs::read(fixture.path("left")).unwrap(), b"left");
        assert_eq!(fs::read(fixture.path("right")).unwrap(), b"right");
    }
}

#[test]
fn either_file_changing_in_place_after_pair_read_is_rejected_before_result() {
    for side in ["left", "right"] {
        let fixture = Fixture::new(b"left", b"right");
        let result = fixture
            .state
            .preview_comparison_before_result(&fixture.request, || {
                // Same length and file identity: SHA256 still must reject new bytes.
                fs::write(
                    fixture.path(side),
                    if side == "left" {
                        b"LEFT".as_slice()
                    } else {
                        b"RIGHT".as_slice()
                    },
                )
                .unwrap();
            });
        assert_eq!(result.unwrap_err().code, "workspaceChanged");
    }
}

#[test]
fn baseline_changed_between_left_and_right_reads_cannot_return_a_mixed_time_pair() {
    let fixture = Fixture::new(b"left", b"right");
    let result = fixture.state.preview_comparison_with_hooks(
        &fixture.request,
        || {
            fs::write(fixture.path("left"), "LEFT").unwrap();
        },
        || {},
    );
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
}

#[test]
fn deleted_or_replaced_node_and_refreshed_old_node_ids_are_rejected() {
    for race in ["deleted", "replaced", "refreshed"] {
        let fixture = Fixture::new(b"left", b"right");
        fs::rename(
            fixture.path("right"),
            fixture.folder.path().join("old-right.txt"),
        )
        .unwrap();
        if race != "deleted" {
            fs::write(fixture.path("right"), "replacement").unwrap();
        }
        if race == "refreshed" {
            fixture
                .state
                .list_directory(&fixture.root.id, &fixture.root.root_id, 200, None)
                .unwrap();
        }
        let error = fixture.preview().unwrap_err();
        assert_eq!(
            error.code,
            if race == "deleted" {
                "io"
            } else if race == "refreshed" {
                "workspaceNode"
            } else {
                "workspaceChanged"
            }
        );
    }
}

#[test]
fn either_file_over_64_mib_is_rejected_without_allocating_its_whole_contents() {
    for side in ["left", "right"] {
        let fixture = Fixture::new(b"left", b"right");
        fs::OpenOptions::new()
            .write(true)
            .open(fixture.path(side))
            .unwrap()
            .set_len(MAX_FILE_BYTES + 1)
            .unwrap();
        assert_eq!(fixture.preview().unwrap_err().code, "tooLarge");
    }
}

#[test]
fn binary_bytes_and_main_binary_extensions_reject_while_svg_and_legacy_text_are_supported() {
    let fixture = Fixture::new(b"a\0b", b"right");
    assert_eq!(fixture.preview().unwrap_err().code, "binary");
    let fixture = Fixture::new(b"left", b"right");
    for extension in BINARY_EXTENSIONS {
        let name = format!("binary.{}", extension.to_uppercase());
        let path = fixture.folder.path().join(&name);
        fs::write(&path, "ASCII contents do not override a binary extension").unwrap();
        let page = fixture
            .state
            .list_directory(&fixture.root.id, &fixture.root.root_id, 200, None)
            .unwrap();
        let node = page
            .entries
            .iter()
            .find(|entry| entry.name == name)
            .unwrap();
        let request = ComparisonRequest {
            workspace_id: fixture.root.id.clone(),
            baseline_node_id: fixture.request.baseline_node_id.clone(),
            node_id: node.id.clone(),
        };
        assert_eq!(
            fixture.state.preview_comparison(&request).unwrap_err().code,
            "binary"
        );
    }
    fs::write(fixture.path("left"), [b'C', b'a', b'f', 0xe9]).unwrap();
    fs::write(fixture.folder.path().join("vector.svg"), "<svg>文本</svg>").unwrap();
    let page = fixture
        .state
        .list_directory(&fixture.root.id, &fixture.root.root_id, 200, None)
        .unwrap();
    let svg = page
        .entries
        .iter()
        .find(|entry| entry.name == "vector.svg")
        .unwrap();
    let request = ComparisonRequest {
        workspace_id: fixture.root.id.clone(),
        baseline_node_id: fixture.request.baseline_node_id.clone(),
        node_id: svg.id.clone(),
    };
    let result = fixture.state.preview_comparison(&request).unwrap();
    assert_eq!(result.left.text, "Café");
    assert_ne!(result.left.encoding, "utf-8");
    assert_eq!(result.right.text, "<svg>文本</svg>");
}

#[test]
fn case_only_rename_invalidates_the_registered_node_before_read_and_before_result() {
    for during_read in [false, true] {
        let fixture = Fixture::new(b"left", b"right");
        let old_path = fixture.path("right");
        let renamed = fixture.folder.path().join("RIGHT.TXT");
        let mut old_spelling_readable = false;
        let mut rename = || {
            fs::rename(&old_path, &renamed).unwrap();
            old_spelling_readable = old_path.is_file();
            if old_spelling_readable {
                assert_eq!(fs::read(&old_path).unwrap(), b"right");
            }
            assert!(fs::read_dir(fixture.folder.path())
                .unwrap()
                .any(|entry| entry.unwrap().file_name() == "RIGHT.TXT"));
        };
        let result = if during_read {
            fixture
                .state
                .preview_comparison_before_result(&fixture.request, &mut rename)
        } else {
            rename();
            fixture.preview()
        };
        let error = result.unwrap_err();
        assert_eq!(
            error.code,
            if old_spelling_readable {
                "workspaceFileMissing"
            } else {
                "io"
            }
        );
    }
}

#[cfg(unix)]
mod unix {
    use super::*;
    use std::{
        ffi::CString,
        os::unix::{
            ffi::OsStrExt,
            fs::{symlink, PermissionsExt},
        },
        time::Instant,
    };

    #[test]
    fn replaced_root_file_link_parent_link_and_fifo_do_not_read_outside_or_block() {
        for replacement in ["root", "file-link", "parent-link", "fifo", "directory"] {
            let parent = tempfile::tempdir().unwrap();
            let outside = tempfile::tempdir().unwrap();
            let root_path = parent.path().join("root");
            fs::create_dir(&root_path).unwrap();
            fs::create_dir(root_path.join("child")).unwrap();
            fs::write(root_path.join("left.txt"), "inside left").unwrap();
            fs::write(root_path.join("child/right.txt"), "inside right").unwrap();
            fs::write(outside.path().join("right.txt"), "outside private").unwrap();
            let state = WorkspaceSessions::default();
            let root = state
                .select(state.begin_pick().unwrap(), &root_path)
                .unwrap();
            let page = state
                .list_directory(&root.id, &root.root_id, 200, None)
                .unwrap();
            let child = page
                .entries
                .iter()
                .find(|entry| entry.name == "child")
                .unwrap();
            let left = page
                .entries
                .iter()
                .find(|entry| entry.name == "left.txt")
                .unwrap();
            let right = state
                .list_directory(&root.id, &child.id, 200, None)
                .unwrap()
                .entries
                .remove(0);
            let request = ComparisonRequest {
                workspace_id: root.id.clone(),
                baseline_node_id: left.id.clone(),
                node_id: right.id,
            };
            match replacement {
                "root" => {
                    fs::rename(&root_path, parent.path().join("old-root")).unwrap();
                    fs::create_dir(&root_path).unwrap();
                }
                "parent-link" => {
                    fs::rename(root_path.join("child"), root_path.join("old-child")).unwrap();
                    symlink(outside.path(), root_path.join("child")).unwrap();
                }
                kind => {
                    let path = root_path.join("child/right.txt");
                    fs::rename(&path, root_path.join("child/old-right.txt")).unwrap();
                    if kind == "file-link" {
                        symlink(outside.path().join("right.txt"), &path).unwrap();
                    } else if kind == "directory" {
                        fs::create_dir(&path).unwrap();
                    } else {
                        let path = CString::new(path.as_os_str().as_bytes()).unwrap();
                        assert_eq!(unsafe { libc::mkfifo(path.as_ptr(), 0o600) }, 0);
                    }
                }
            }
            let start = Instant::now();
            assert!(state.preview_comparison(&request).is_err());
            assert!(start.elapsed().as_secs() < 2);
            assert_eq!(
                fs::read_to_string(outside.path().join("right.txt")).unwrap(),
                "outside private"
            );
        }
    }

    #[test]
    fn unreadable_leaf_is_rejected_without_changing_its_permissions() {
        let fixture = Fixture::new(b"left", b"right");
        fs::set_permissions(fixture.path("right"), fs::Permissions::from_mode(0o000)).unwrap();
        if unsafe { libc::geteuid() } != 0 {
            assert!(fixture.preview().is_err());
        }
        assert_eq!(
            fs::metadata(fixture.path("right"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0
        );
        fs::set_permissions(fixture.path("right"), fs::Permissions::from_mode(0o600)).unwrap();
    }
}
