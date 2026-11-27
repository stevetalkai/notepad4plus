use super::{
    node_utilities_models::{NodeTextKind, ShowNodeMode},
    node_utilities_platform::{interface_unavailable, show_with_fallback, ShowAttempt},
    rename_tests::node,
    tests::select,
    WorkspaceSessions,
};
use crate::files::{FileError, FileSessions};
use std::{cell::Cell, fs, path::Path};

struct Fixture {
    folder: tempfile::TempDir,
    state: WorkspaceSessions,
    root: super::session::WorkspaceInfo,
    file: String,
    directory: String,
}

impl Fixture {
    fn new() -> Self {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("space #中文.tar.txt"), "original text").unwrap();
        fs::create_dir(folder.path().join("nested folder")).unwrap();
        let state = WorkspaceSessions::default();
        let root = select(&state, folder.path());
        let file = node(&state, &root, "space #中文.tar.txt");
        let directory = node(&state, &root, "nested folder");
        Self {
            folder,
            state,
            root,
            file,
            directory,
        }
    }
    fn path(&self, name: &str) -> std::path::PathBuf {
        self.folder.path().canonicalize().unwrap().join(name)
    }
}

#[test]
fn native_text_uses_registered_real_path_and_full_filename_without_uri_encoding_or_quotes() {
    let f = Fixture::new();
    for (id, name, directory) in [
        (&f.file, "space #中文.tar.txt", false),
        (&f.directory, "nested folder", true),
    ] {
        let path = f
            .state
            .read_node_text(&f.root.id, id, NodeTextKind::Path)
            .unwrap();
        let basename = f
            .state
            .read_node_text(&f.root.id, id, NodeTextKind::Name)
            .unwrap();
        assert_eq!(path.text, f.path(name).to_str().unwrap());
        assert_eq!(basename.text, name);
        for result in [path, basename] {
            assert_eq!(result.workspace_id, f.root.id);
            assert_eq!(&result.node_id, id);
            assert_eq!(&result.entry.id, id);
            assert_eq!(result.entry.is_directory, directory);
            assert_eq!(result.entry.name, name);
        }
    }
    assert_eq!(
        fs::read_to_string(f.path("space #中文.tar.txt")).unwrap(),
        "original text"
    );
}

#[test]
fn text_and_show_reject_root_and_unregistered_ids_before_platform_or_clipboard_work() {
    let f = Fixture::new();
    for id in [&f.root.root_id, "unregistered", "../outside", "/arbitrary"] {
        for kind in [NodeTextKind::Path, NodeTextKind::Name] {
            assert_eq!(
                f.state
                    .read_node_text(&f.root.id, id, kind)
                    .unwrap_err()
                    .code,
                "workspaceNode"
            );
        }
        assert_eq!(
            f.state
                .show_node_with(&f.root.id, id, |_, _, _| panic!(
                    "must not reach system adapter"
                ))
                .unwrap_err()
                .code,
            "workspaceNode"
        );
    }
}

#[test]
fn replaced_file_identity_blocks_native_text_and_system_request() {
    let f = Fixture::new();
    let path = f.path("space #中文.tar.txt");
    fs::rename(&path, f.path("original-held.txt")).unwrap();
    fs::write(&path, "replacement").unwrap();
    assert_eq!(
        f.state
            .read_node_text(&f.root.id, &f.file, NodeTextKind::Path)
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
    assert_eq!(
        f.state
            .show_node_with(&f.root.id, &f.file, |_, _, _| panic!())
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
    assert_eq!(fs::read_to_string(path).unwrap(), "replacement");
}

#[test]
fn replacement_before_text_return_rejects_a_stale_copy_value() {
    let f = Fixture::new();
    let path = f.path("space #中文.tar.txt");
    let result = f
        .state
        .node_text_before_finish(&f.root.id, &f.file, NodeTextKind::Name, || {
            fs::rename(&path, f.path("held.txt")).unwrap();
            fs::write(&path, "replacement").unwrap();
        });
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
}

#[test]
fn close_or_switch_rejects_old_ids_without_calling_system_adapter() {
    for switch in [true, false] {
        let f = Fixture::new();
        let next = tempfile::tempdir().unwrap();
        if switch {
            select(&f.state, next.path());
        } else {
            f.state.close(&f.root.id).unwrap();
        }
        assert!(f
            .state
            .read_node_text(&f.root.id, &f.file, NodeTextKind::Name)
            .is_err());
        assert!(f
            .state
            .show_node_with(&f.root.id, &f.file, |_, _, _| panic!())
            .is_err());
    }
}

#[test]
fn missing_registered_item_returns_failure_without_system_request() {
    let f = Fixture::new();
    fs::rename(f.path("space #中文.tar.txt"), f.path("moved.txt")).unwrap();
    assert!(f
        .state
        .read_node_text(&f.root.id, &f.file, NodeTextKind::Name)
        .is_err());
    assert!(f
        .state
        .show_node_with(&f.root.id, &f.file, |_, _, _| panic!())
        .is_err());
}

#[test]
fn simulated_file_and_directory_requests_receive_real_paths_and_report_only_the_adapter_mode() {
    let f = Fixture::new();
    let files = FileSessions::default();
    let document = f.state.open_file(&files, &f.root.id, &f.file).unwrap();
    let baseline = files.0.lock().unwrap()[&document.id].clone();
    for (id, name, directory, mode) in [
        (
            &f.file,
            "space #中文.tar.txt",
            false,
            ShowNodeMode::SelectionRequested,
        ),
        (
            &f.directory,
            "nested folder",
            true,
            ShowNodeMode::ParentOpened,
        ),
    ] {
        let result = f
            .state
            .show_node_with(&f.root.id, id, |path, is_directory, recheck| {
                assert_eq!(path, f.path(name));
                assert_eq!(is_directory, directory);
                recheck()?;
                Ok(mode)
            })
            .unwrap();
        assert_eq!(result.mode, mode);
        assert_eq!(result.workspace_id, f.root.id);
        assert_eq!(&result.node_id, id);
        assert_eq!(&result.entry.id, id);
    }
    let after = files.0.lock().unwrap()[&document.id].clone();
    assert!(std::sync::Arc::ptr_eq(
        &baseline.saved_text,
        &after.saved_text
    ));
    assert_eq!(baseline.version, after.version);
    assert_eq!(baseline.path, after.path);
    assert!(files.1.lock().unwrap().is_empty());
}

#[test]
fn actual_system_failure_propagates_and_does_not_change_tree_or_documents() {
    let f = Fixture::new();
    let result = f.state.show_node_with(&f.root.id, &f.file, |_, _, _| {
        Err(FileError::new(
            "workspaceRevealUnavailable",
            "simulated denial",
        ))
    });
    let error = result.unwrap_err();
    assert_eq!(error.code, "workspaceRevealUnavailable");
    assert_eq!(error.detail, "simulated denial");
    assert!(f
        .state
        .read_node_text(&f.root.id, &f.file, NodeTextKind::Name)
        .is_ok());
    assert_eq!(
        fs::read_to_string(f.path("space #中文.tar.txt")).unwrap(),
        "original text"
    );
}

#[test]
fn adapter_recheck_and_post_request_check_reject_external_replacement() {
    for check_inside in [true, false] {
        let f = Fixture::new();
        let result = f
            .state
            .show_node_with(&f.root.id, &f.file, |path, _, recheck| {
                fs::rename(path, f.path("held.txt")).unwrap();
                fs::write(path, "new object").unwrap();
                if check_inside {
                    recheck()?;
                }
                Ok(ShowNodeMode::SelectionRequested)
            });
        assert_eq!(result.unwrap_err().code, "workspaceChanged");
    }
}

#[test]
fn replaced_root_and_registered_parent_cannot_show_or_copy_an_item_from_the_old_handle() {
    for replace_root in [true, false] {
        let f = Fixture::new();
        fs::write(
            f.path("nested folder").join("child.txt"),
            "retained original",
        )
        .unwrap();
        let child = f
            .state
            .list_directory(&f.root.id, &f.directory, 200, None)
            .unwrap()
            .entries
            .remove(0)
            .id;
        if replace_root {
            let staging = tempfile::tempdir().unwrap();
            let canonical_root = f.folder.path().canonicalize().unwrap();
            fs::rename(&canonical_root, staging.path().join("old-root")).unwrap();
            fs::create_dir(&canonical_root).unwrap();
            assert_eq!(
                f.state
                    .read_node_text(&f.root.id, &child, NodeTextKind::Name)
                    .unwrap_err()
                    .code,
                "workspaceChanged"
            );
            assert_eq!(
                f.state
                    .show_node_with(&f.root.id, &child, |_, _, _| panic!())
                    .unwrap_err()
                    .code,
                "workspaceChanged"
            );
        } else {
            fs::rename(f.path("nested folder"), f.path("held directory")).unwrap();
            fs::create_dir(f.path("nested folder")).unwrap();
            fs::write(f.path("nested folder").join("child.txt"), "replacement").unwrap();
            assert_eq!(
                f.state
                    .read_node_text(&f.root.id, &child, NodeTextKind::Name)
                    .unwrap_err()
                    .code,
                "workspaceChanged"
            );
            assert_eq!(
                f.state
                    .show_node_with(&f.root.id, &child, |_, _, _| panic!())
                    .unwrap_err()
                    .code,
                "workspaceChanged"
            );
        }
    }
}

#[test]
fn missing_linux_interface_cannot_open_a_parent_after_the_target_was_replaced() {
    let f = Fixture::new();
    let result = f
        .state
        .show_node_with(&f.root.id, &f.file, |path, _, recheck| {
            show_with_fallback(
                path,
                recheck,
                |path| {
                    fs::rename(path, f.path("held.txt")).unwrap();
                    fs::write(path, "new object").unwrap();
                    Ok(ShowAttempt::InterfaceUnavailable)
                },
                |_| panic!("must not open a changed parent/target"),
            )
        });
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
}

#[test]
fn linux_parent_fallback_requires_an_explicit_missing_interface_and_reports_parent_mode() {
    let path = Path::new("/selected/dir/item.txt");
    let calls = Cell::new(0);
    let recheck = || Ok(());
    let mode = show_with_fallback(
        path,
        &recheck,
        |received| {
            assert_eq!(received, path);
            Ok(ShowAttempt::InterfaceUnavailable)
        },
        |received| {
            assert_eq!(received, path.parent().unwrap());
            calls.set(calls.get() + 1);
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(mode, ShowNodeMode::ParentOpened);
    assert_eq!(calls.get(), 1);
    let mode = show_with_fallback(
        path,
        &recheck,
        |_| Ok(ShowAttempt::SelectionRequested),
        |_| panic!(),
    )
    .unwrap();
    assert_eq!(mode, ShowNodeMode::SelectionRequested);
    let error = show_with_fallback(
        path,
        &recheck,
        |_| Err(FileError::new("workspaceRevealUnavailable", "timeout")),
        |_| panic!(),
    )
    .unwrap_err();
    assert_eq!(error.detail, "timeout");
    let error = show_with_fallback(
        path,
        &recheck,
        |_| Ok(ShowAttempt::InterfaceUnavailable),
        |_| {
            Err(FileError::new(
                "workspaceRevealUnavailable",
                "no parent handler",
            ))
        },
    )
    .unwrap_err();
    assert_eq!(error.detail, "no parent handler");
}

#[test]
fn linux_fallback_classification_excludes_permission_timeout_and_transport_failures() {
    for suffix in [
        "ServiceUnknown",
        "NameHasNoOwner",
        "UnknownObject",
        "UnknownInterface",
        "UnknownMethod",
    ] {
        assert!(interface_unavailable(Some(&format!(
            "org.freedesktop.DBus.Error.{suffix}"
        ))));
    }
    for suffix in [
        "AccessDenied",
        "NoReply",
        "Timeout",
        "Disconnected",
        "Failed",
        "InvalidArgs",
    ] {
        assert!(!interface_unavailable(Some(&format!(
            "org.freedesktop.DBus.Error.{suffix}"
        ))));
    }
    assert!(!interface_unavailable(None));
    assert!(!interface_unavailable(Some("UnknownMethod")));
}

#[cfg(unix)]
#[test]
fn symlink_target_or_ancestor_substitution_is_rejected_before_system_call() {
    use std::os::unix::fs::symlink;
    for ancestor in [true, false] {
        let f = Fixture::new();
        let outside = tempfile::tempdir().unwrap();
        let id = if ancestor {
            fs::write(f.path("nested folder").join("child.txt"), "inside").unwrap();
            let child = f
                .state
                .list_directory(&f.root.id, &f.directory, 200, None)
                .unwrap()
                .entries
                .remove(0)
                .id;
            fs::rename(f.path("nested folder"), f.path("held directory")).unwrap();
            symlink(outside.path(), f.path("nested folder")).unwrap();
            child
        } else {
            let target = outside.path().join("outside.txt");
            fs::write(&target, "outside").unwrap();
            fs::rename(f.path("space #中文.tar.txt"), f.path("held.txt")).unwrap();
            symlink(target, f.path("space #中文.tar.txt")).unwrap();
            f.file.clone()
        };
        assert_eq!(
            f.state
                .read_node_text(&f.root.id, &id, NodeTextKind::Path)
                .unwrap_err()
                .code,
            "workspaceLink"
        );
        assert_eq!(
            f.state
                .show_node_with(&f.root.id, &id, |_, _, _| panic!())
                .unwrap_err()
                .code,
            "workspaceLink"
        );
    }
}

#[cfg(target_os = "linux")]
#[test]
fn non_unicode_native_name_is_an_explicit_copy_error_without_lossy_substitution() {
    use std::os::unix::ffi::OsStringExt;
    let f = Fixture::new();
    let basename = std::ffi::OsString::from_vec(b"name\xff.txt".to_vec());
    let path = f.folder.path().join(&basename);
    fs::write(&path, "bytes").unwrap();
    let id = f
        .state
        .list_directory(&f.root.id, &f.root.root_id, 200, None)
        .unwrap()
        .entries
        .into_iter()
        .find(|entry| entry.name.contains('\u{fffd}'))
        .unwrap()
        .id;
    for kind in [NodeTextKind::Path, NodeTextKind::Name] {
        assert_eq!(
            f.state
                .read_node_text(&f.root.id, &id, kind)
                .unwrap_err()
                .code,
            "workspaceNodeTextEncoding"
        );
    }
    f.state
        .show_node_with(&f.root.id, &id, |received, _, recheck| {
            assert_eq!(received.file_name().unwrap(), basename);
            recheck()?;
            Ok(ShowNodeMode::SelectionRequested)
        })
        .unwrap();
    assert_eq!(fs::read_to_string(path).unwrap(), "bytes");
}

#[cfg(unix)]
#[test]
fn non_unicode_text_conversion_never_replaces_filename_bytes_with_display_characters() {
    use std::os::unix::ffi::OsStringExt;
    for bytes in [
        b"name\xff.txt".as_slice(),
        b"/native/path\xfe/name.txt".as_slice(),
    ] {
        let value = std::ffi::OsString::from_vec(bytes.into());
        assert_eq!(
            super::node_utilities_service::copy_text(&value)
                .unwrap_err()
                .code,
            "workspaceNodeTextEncoding"
        );
    }
    let value = std::ffi::OsStr::new("name�.txt");
    assert_eq!(
        super::node_utilities_service::copy_text(value).unwrap(),
        "name�.txt"
    );
}
