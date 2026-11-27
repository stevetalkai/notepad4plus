use super::{
    paths,
    tests::{entries, select},
    WorkspaceSessions,
};
use crate::files::FileSessions;
use std::fs;

#[test]
#[cfg(unix)]
fn deleted_or_replaced_root_does_not_keep_serving_its_old_handle() {
    let parent = tempfile::tempdir().unwrap();
    let path = parent.path().join("root");
    fs::create_dir(&path).unwrap();
    fs::write(path.join("file"), "original").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, &path);
    let node = entries(&state, &root).remove(0);
    fs::rename(&path, parent.path().join("old-root")).unwrap();
    assert!(state
        .list_directory(&root.id, &root.root_id, 200, None)
        .is_err());
    fs::create_dir(&path).unwrap();
    fs::write(path.join("file"), "replacement").unwrap();
    assert_eq!(
        state
            .open_file(&FileSessions::default(), &root.id, &node.id)
            .err()
            .unwrap()
            .code,
        "workspaceChanged"
    );
}

#[test]
fn deleted_or_replaced_files_and_directories_reject_old_ids_and_refresh_registers_new_ids() {
    let folder = tempfile::tempdir().unwrap();
    fs::create_dir(folder.path().join("child")).unwrap();
    fs::write(folder.path().join("file"), "old").unwrap();
    fs::write(folder.path().join("child/inside"), "inside").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let listed = entries(&state, &root);
    let directory = listed.iter().find(|node| node.name == "child").unwrap();
    let old_file = listed.iter().find(|node| node.name == "file").unwrap();
    let child_file = state
        .list_directory(&root.id, &directory.id, 200, None)
        .unwrap()
        .entries
        .remove(0);
    fs::rename(folder.path().join("file"), folder.path().join("old-file")).unwrap();
    fs::write(folder.path().join("file"), "new").unwrap();
    assert_eq!(
        state
            .open_file(&FileSessions::default(), &root.id, &old_file.id)
            .err()
            .unwrap()
            .code,
        "workspaceChanged"
    );
    fs::rename(folder.path().join("child"), folder.path().join("old-child")).unwrap();
    fs::create_dir(folder.path().join("child")).unwrap();
    fs::write(folder.path().join("child/inside"), "replacement").unwrap();
    assert_eq!(
        state
            .list_directory(&root.id, &directory.id, 200, None)
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
    assert_eq!(
        state
            .open_file(&FileSessions::default(), &root.id, &child_file.id)
            .err()
            .unwrap()
            .code,
        "workspaceChanged"
    );
    let refreshed = entries(&state, &root);
    let new_file = refreshed.iter().find(|node| node.name == "file").unwrap();
    assert_ne!(new_file.id, old_file.id);
    assert_eq!(
        state
            .open_file(&FileSessions::default(), &root.id, &old_file.id)
            .err()
            .unwrap()
            .code,
        "workspaceNode"
    );
    assert_eq!(
        state
            .open_file(&FileSessions::default(), &root.id, &child_file.id)
            .err()
            .unwrap()
            .code,
        "workspaceNode"
    );
    fs::remove_file(folder.path().join("file")).unwrap();
    assert!(state
        .open_file(&FileSessions::default(), &root.id, &new_file.id)
        .is_err());
}

#[test]
fn relative_component_validation_rejects_parent_and_absolute_paths() {
    use std::path::Path;
    for path in ["..", "child/../outside", "/root-prefix-other/file"] {
        assert_eq!(
            paths::check_relative(Path::new(path)).unwrap_err().code,
            "workspacePath"
        );
    }
    assert!(paths::check_relative(Path::new("合法目录/file2")).is_ok());
    assert!(paths::check_relative(Path::new("")).is_ok());
}

#[cfg(unix)]
mod unix {
    use super::*;
    use cap_fs_ext::MetadataExt;
    use std::{
        ffi::CString,
        os::unix::{ffi::OsStrExt, fs::symlink},
        path::Path,
        time::Instant,
    };

    fn file_node(root: &cap_std::fs::Dir, name: &str) -> paths::Node {
        let metadata = root.symlink_metadata(name).unwrap();
        assert!(metadata.ino() > 0);
        paths::Node {
            relative: name.into(),
            chain: vec![(name.into(), paths::Identity::of(&metadata))],
            is_directory: false,
        }
    }

    fn fifo(path: &Path) {
        let path = CString::new(path.as_os_str().as_bytes()).unwrap();
        // Only creates the named pipe inside this test's temporary directory.
        assert_eq!(unsafe { libc::mkfifo(path.as_ptr(), 0o600) }, 0);
    }

    #[test]
    fn links_cycles_same_prefix_outside_and_special_files_are_not_listed_or_opened() {
        let parent = tempfile::tempdir().unwrap();
        let root_path = parent.path().join("root");
        let outside = parent.path().join("root-other");
        fs::create_dir(&root_path).unwrap();
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("outside.txt"), "private outside").unwrap();
        fs::write(root_path.join("file"), "root text").unwrap();
        symlink(&outside, root_path.join("outside")).unwrap();
        symlink(&root_path, root_path.join("cycle")).unwrap();
        symlink(outside.join("outside.txt"), root_path.join("linked-file")).unwrap();
        fifo(&root_path.join("pipe"));
        let state = WorkspaceSessions::default();
        let root = select(&state, &root_path);
        let listed = entries(&state, &root);
        assert_eq!(
            listed
                .iter()
                .map(|node| node.name.as_str())
                .collect::<Vec<_>>(),
            ["file"]
        );
        let file = &listed[0];
        fs::rename(root_path.join("file"), root_path.join("old-file")).unwrap();
        symlink(outside.join("outside.txt"), root_path.join("file")).unwrap();
        assert_eq!(
            state
                .open_file(&FileSessions::default(), &root.id, &file.id)
                .err()
                .unwrap()
                .code,
            "workspaceLink"
        );
        assert_eq!(
            fs::read_to_string(outside.join("outside.txt")).unwrap(),
            "private outside"
        );
    }

    #[test]
    fn selecting_a_link_or_unreadable_directory_preserves_previous_root() {
        let folder = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        symlink(outside.path(), folder.path().join("link")).unwrap();
        let state = WorkspaceSessions::default();
        let root = select(&state, folder.path());
        let error = state
            .select(state.begin_pick().unwrap(), &folder.path().join("link"))
            .unwrap_err();
        assert_eq!(error.code, "workspaceLink");
        assert!(entries(&state, &root).is_empty());
        fs::create_dir(folder.path().join("denied")).unwrap();
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(
            folder.path().join("denied"),
            fs::Permissions::from_mode(0o0),
        )
        .unwrap();
        if unsafe { libc::geteuid() } != 0 {
            assert!(state
                .select(state.begin_pick().unwrap(), &folder.path().join("denied"))
                .is_err());
            assert_eq!(entries(&state, &root).len(), 1);
        }
        fs::set_permissions(
            folder.path().join("denied"),
            fs::Permissions::from_mode(0o700),
        )
        .unwrap();
    }

    #[test]
    fn file_replaced_with_fifo_before_open_returns_without_blocking() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("file");
        fs::write(&path, "text").unwrap();
        let (_, root, _) = paths::selected_root(folder.path()).unwrap();
        let node = file_node(&root, "file");
        let start = Instant::now();
        let result = paths::read_file_before_open(&root, &node, || {
            fs::rename(&path, folder.path().join("old-file")).unwrap();
            fifo(&path);
        });
        assert_eq!(result.unwrap_err().code, "workspaceChanged");
        assert!(start.elapsed().as_secs() < 2);
    }

    #[test]
    fn file_replaced_with_directory_or_link_between_check_and_open_is_rejected() {
        let folder = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("file"), "outside").unwrap();
        for kind in ["directory", "link"] {
            let path = folder.path().join(kind);
            fs::write(&path, "original").unwrap();
            let (_, root, _) = paths::selected_root(folder.path()).unwrap();
            let node = file_node(&root, kind);
            let result = paths::read_file_before_open(&root, &node, || {
                fs::rename(&path, folder.path().join(format!("old-{kind}"))).unwrap();
                if kind == "directory" {
                    fs::create_dir(&path).unwrap();
                } else {
                    symlink(outside.path().join("file"), &path).unwrap();
                }
            });
            assert!(result.is_err());
        }
    }

    #[test]
    fn parent_directory_replaced_with_link_does_not_follow_outside_before_or_after_read() {
        let folder = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::create_dir(folder.path().join("parent")).unwrap();
        fs::write(folder.path().join("parent/file"), "inside").unwrap();
        fs::write(outside.path().join("file"), "outside").unwrap();
        let (_, root, _) = paths::selected_root(folder.path()).unwrap();
        let node = paths::Node {
            relative: "parent/file".into(),
            chain: ["parent", "parent/file"]
                .iter()
                .map(|path| {
                    (
                        Path::new(path).file_name().unwrap().to_os_string(),
                        paths::Identity::of(&root.symlink_metadata(path).unwrap()),
                    )
                })
                .collect(),
            is_directory: false,
        };
        let result = paths::read_file_before_open(&root, &node, || {
            fs::rename(
                folder.path().join("parent"),
                folder.path().join("old-parent"),
            )
            .unwrap();
            symlink(outside.path(), folder.path().join("parent")).unwrap();
        });
        assert!(result.is_err());
        assert!(paths::read_file(&root, &node).is_err());
        assert_eq!(
            fs::read_to_string(outside.path().join("file")).unwrap(),
            "outside"
        );
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn non_utf8_names_keep_distinct_ids_and_original_paths_for_native_reads() {
        use std::{ffi::OsString, os::unix::ffi::OsStringExt};
        let folder = tempfile::tempdir().unwrap();
        for byte in [0xfe, 0xff] {
            fs::write(
                folder.path().join(OsString::from_vec(vec![b'f', byte])),
                [byte],
            )
            .unwrap();
        }
        let state = WorkspaceSessions::default();
        let root = select(&state, folder.path());
        let listed = entries(&state, &root);
        assert_eq!(listed.len(), 2);
        assert_ne!(listed[0].id, listed[1].id);
        assert_eq!(listed[0].name, listed[1].name);
        let documents = FileSessions::default();
        for entry in listed {
            state.open_file(&documents, &root.id, &entry.id).unwrap();
        }
        let records = documents.0.lock().unwrap();
        assert_eq!(records.len(), 2);
        assert!(records.values().all(|record| record.path.exists()));
    }
}
