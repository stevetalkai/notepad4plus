use super::{
    creation_paths,
    creation_test_hooks::{with_hook, Stage},
    tests::{entries, select},
    WorkspaceSessions,
};
use crate::files::{FileSessions, MAX_FILE_BYTES};
use std::{
    fs,
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
};

fn file_id(state: &WorkspaceSessions, root: &super::session::WorkspaceInfo, name: &str) -> String {
    entries(state, root)
        .into_iter()
        .find(|entry| entry.name == name)
        .unwrap()
        .id
}

fn incomplete(error: crate::files::FileError) {
    assert_eq!(error.code, "workspaceCreationIncomplete");
    assert!(error.detail.contains("workspaceChanged"));
    assert!(error.detail.contains("may remain"));
}

#[test]
fn new_empty_utf8_files_skip_file_and_directory_collisions_and_register_new_ids() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("Untitled"), "keep").unwrap();
    fs::create_dir(folder.path().join("Untitled 2")).unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let result = state.create_file(&root.id, &root.root_id).unwrap();
    assert_eq!(result.workspace_id, root.id);
    assert_eq!(result.parent_id, root.root_id);
    assert_eq!(result.entry.name, "Untitled 3");
    assert!(!result.entry.is_directory);
    assert!(uuid::Uuid::parse_str(&result.entry.id).is_ok());
    assert_eq!(fs::read(folder.path().join("Untitled 3")).unwrap(), b"");
    assert_eq!(fs::read(folder.path().join("Untitled")).unwrap(), b"keep");
    let documents = FileSessions::default();
    assert!(documents.0.lock().unwrap().is_empty());
    let opened = state
        .open_file(&documents, &root.id, &result.entry.id)
        .unwrap();
    assert_eq!(opened.text, "");
    assert_eq!(opened.encoding, "utf-8");
    let next = state.create_file(&root.id, &root.root_id).unwrap();
    assert_eq!(next.entry.name, "Untitled 4");
    assert_ne!(result.entry.id, next.entry.id);
    let listed = entries(&state, &root);
    assert_eq!(
        listed
            .iter()
            .find(|item| item.name == "Untitled 3")
            .unwrap()
            .id,
        result.entry.id
    );
}

#[test]
fn create_in_registered_subdirectory_leaves_root_and_documents_alone() {
    let folder = tempfile::tempdir().unwrap();
    fs::create_dir(folder.path().join("sub")).unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let sub = file_id(&state, &root, "sub");
    let result = state.create_file(&root.id, &sub).unwrap();
    assert_eq!(result.parent_id, sub);
    assert!(!folder.path().join("Untitled").exists());
    assert!(folder.path().join("sub/Untitled").is_file());
    let listed = state.list_directory(&root.id, &sub, 200, None).unwrap();
    assert_eq!(listed.entries[0].id, result.entry.id);
}

#[test]
fn raw_binary_copy_uses_disk_bytes_without_replacing_a_registered_saved_baseline() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("source.txt");
    fs::write(&path, b"saved\r\n").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = file_id(&state, &root, "source.txt");
    let documents = FileSessions::default();
    let original = state.open_file(&documents, &root.id, &id).unwrap();
    let previous = documents
        .0
        .lock()
        .unwrap()
        .get(&original.id)
        .unwrap()
        .clone();
    let disk_bytes = [0xff, 0xfe, 0, 0xff, b'\n', 0, 0x80, 0x89];
    fs::write(&path, disk_bytes).unwrap();
    let copy = state.duplicate_file(&root.id, &id).unwrap();
    assert_eq!(copy.entry.name, "source copy.txt");
    assert_eq!(
        fs::read(folder.path().join("source copy.txt")).unwrap(),
        disk_bytes
    );
    let records = documents.0.lock().unwrap();
    assert_eq!(records.len(), 1);
    let after = records.get(&original.id).unwrap();
    assert_eq!(after.path, previous.path);
    assert_eq!(after.version, previous.version);
    assert_eq!(after.saved_text, previous.saved_text);
    assert_eq!(after.encoding, previous.encoding);
}

#[test]
fn copied_names_keep_last_extension_and_skip_file_directory_and_link_collisions() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("archive.tar.gz"), "gzip bytes").unwrap();
    fs::write(folder.path().join("archive.tar copy.gz"), "keep").unwrap();
    fs::create_dir(folder.path().join("archive.tar copy 2.gz")).unwrap();
    fs::write(folder.path().join("plain"), "plain bytes").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let zipped = file_id(&state, &root, "archive.tar.gz");
    let result = state.duplicate_file(&root.id, &zipped).unwrap();
    assert_eq!(result.entry.name, "archive.tar copy 3.gz");
    assert_eq!(
        fs::read(folder.path().join("archive.tar copy.gz")).unwrap(),
        b"keep"
    );
    let plain = file_id(&state, &root, "plain");
    assert_eq!(
        state.duplicate_file(&root.id, &plain).unwrap().entry.name,
        "plain copy"
    );
}

#[test]
fn copy_can_stream_more_than_the_text_open_limit_with_fixed_memory() {
    use sha2::{Digest, Sha256};
    fn digest(path: &Path) -> [u8; 32] {
        let mut file = fs::File::open(path).unwrap();
        let mut buffer = [0; creation_paths::COPY_BUFFER_BYTES];
        let mut hash = Sha256::new();
        loop {
            let read = file.read(&mut buffer).unwrap();
            if read == 0 {
                break;
            }
            hash.update(&buffer[..read]);
        }
        hash.finalize().into()
    }
    let folder = tempfile::tempdir().unwrap();
    let source = folder.path().join("large.bin");
    let mut file = fs::File::create(&source).unwrap();
    file.set_len(MAX_FILE_BYTES + 17).unwrap();
    file.write_all(b"start").unwrap();
    file.seek(SeekFrom::End(-4)).unwrap();
    file.write_all(b"tail").unwrap();
    drop(file);
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = file_id(&state, &root, "large.bin");
    let result = state.duplicate_file(&root.id, &id).unwrap();
    let destination = folder.path().join("large copy.bin");
    assert_eq!(
        fs::metadata(&destination).unwrap().len(),
        MAX_FILE_BYTES + 17
    );
    assert_eq!(digest(&source), digest(&destination));
    assert_eq!(result.entry.name, "large copy.bin");
}

#[test]
fn read_only_source_copies_successfully_and_retains_basic_permissions() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("read-only.txt");
    fs::write(&path, "readable").unwrap();
    let original_permissions = fs::metadata(&path).unwrap().permissions();
    let mut permissions = original_permissions.clone();
    permissions.set_readonly(true);
    fs::set_permissions(&path, permissions).unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = file_id(&state, &root, "read-only.txt");
    let result = state.duplicate_file(&root.id, &id).unwrap();
    let destination = folder.path().join("read-only copy.txt");
    assert_eq!(fs::read(&destination).unwrap(), b"readable");
    assert!(fs::metadata(&destination).unwrap().permissions().readonly());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode(),
            fs::metadata(&destination).unwrap().permissions().mode()
        );
    }
    assert_eq!(result.entry.name, "read-only copy.txt");
    fs::set_permissions(&path, original_permissions.clone()).unwrap();
    fs::set_permissions(&destination, original_permissions).unwrap();
}

#[test]
fn wrong_root_unknown_ids_and_wrong_node_types_do_not_write() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("file"), "body").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let file = file_id(&state, &root, "file");
    for id in ["unknown", "../file", folder.path().to_str().unwrap()] {
        assert_eq!(
            state.create_file(&root.id, id).unwrap_err().code,
            "workspaceNode"
        );
        assert_eq!(
            state.duplicate_file(&root.id, id).unwrap_err().code,
            "workspaceNode"
        );
    }
    assert_eq!(
        state.create_file(&root.id, &file).unwrap_err().code,
        "workspaceNode"
    );
    assert_eq!(
        state
            .duplicate_file(&root.id, &root.root_id)
            .unwrap_err()
            .code,
        "workspaceNode"
    );
    let other = tempfile::tempdir().unwrap();
    select(&state, other.path());
    assert_eq!(
        state.create_file(&root.id, &root.root_id).unwrap_err().code,
        "workspaceChanged"
    );
    assert_eq!(
        state.duplicate_file(&root.id, &file).unwrap_err().code,
        "workspaceChanged"
    );
    assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
    assert_eq!(fs::read_dir(other.path()).unwrap().count(), 0);
}

#[test]
fn source_replaced_by_a_directory_is_rejected_before_any_destination_exists() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("file"), "body").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = file_id(&state, &root, "file");
    fs::rename(folder.path().join("file"), folder.path().join("old-file")).unwrap();
    fs::create_dir(folder.path().join("file")).unwrap();
    assert!(state.duplicate_file(&root.id, &id).is_err());
    assert!(!folder.path().join("file copy").exists());
}

#[test]
fn an_ancestor_replaced_before_exclusive_create_is_rejected_without_writing_either_tree() {
    let folder = tempfile::tempdir().unwrap();
    fs::create_dir(folder.path().join("sub")).unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = file_id(&state, &root, "sub");
    let path = folder.path().to_owned();
    let result = with_hook(
        move |stage, _| {
            if stage == Stage::BeforeCreate {
                fs::rename(path.join("sub"), path.join("old-sub")).unwrap();
                fs::create_dir(path.join("sub")).unwrap();
            }
        },
        || state.create_file(&root.id, &id),
    );
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
    assert!(!folder.path().join("old-sub/Untitled").exists());
    assert!(!folder.path().join("sub/Untitled").exists());
}

#[test]
fn root_replaced_after_create_returns_incomplete_and_never_deletes_the_created_file() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("root");
    fs::create_dir(&path).unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, &path);
    let parent = folder.path().to_owned();
    let result = with_hook(
        move |stage, _| {
            if stage == Stage::AfterCreate {
                fs::rename(parent.join("root"), parent.join("old-root")).unwrap();
                fs::create_dir(parent.join("root")).unwrap();
            }
        },
        || state.create_file(&root.id, &root.root_id),
    );
    incomplete(result.unwrap_err());
    assert!(folder.path().join("old-root/Untitled").exists());
    assert!(!path.join("Untitled").exists());
}

#[test]
fn source_content_and_length_changes_after_copy_reject_with_no_false_success() {
    for changed in [b"next".as_slice(), b"longer".as_slice()] {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("file"), b"body").unwrap();
        let state = WorkspaceSessions::default();
        let root = select(&state, folder.path());
        let id = file_id(&state, &root, "file");
        let path = folder.path().join("file");
        let changed = changed.to_vec();
        let result = with_hook(
            move |stage, _| {
                if stage == Stage::AfterCopy {
                    fs::write(&path, &changed).unwrap();
                }
            },
            || state.duplicate_file(&root.id, &id),
        );
        incomplete(result.unwrap_err());
        assert_eq!(fs::read(folder.path().join("file copy")).unwrap(), b"body");
    }
}

#[test]
fn source_replacement_after_copy_is_rejected_even_when_body_and_length_match() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("file"), b"body").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = file_id(&state, &root, "file");
    let path = folder.path().to_owned();
    let result = with_hook(
        move |stage, _| {
            if stage == Stage::AfterCopy {
                fs::rename(path.join("file"), path.join("old-file")).unwrap();
                fs::write(path.join("file"), b"body").unwrap();
            }
        },
        || state.duplicate_file(&root.id, &id),
    );
    incomplete(result.unwrap_err());
}

#[test]
fn destination_replacement_is_not_deleted_or_modified_by_failure_cleanup() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("file"), b"body").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = file_id(&state, &root, "file");
    let path = folder.path().to_owned();
    let result = with_hook(
        move |stage, relative| {
            if stage == Stage::AfterCreate {
                fs::rename(path.join(relative), path.join("our-original-file")).unwrap();
                fs::write(path.join(relative), b"someone else's replacement").unwrap();
            }
        },
        || state.duplicate_file(&root.id, &id),
    );
    incomplete(result.unwrap_err());
    assert_eq!(
        fs::read(folder.path().join("file copy")).unwrap(),
        b"someone else's replacement"
    );
    assert_eq!(
        fs::read(folder.path().join("our-original-file")).unwrap(),
        b"body"
    );
}

#[test]
fn final_destination_hash_rejects_same_length_edits_and_empty_file_becoming_nonempty() {
    for duplicate in [false, true] {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("file"), b"body").unwrap();
        let state = WorkspaceSessions::default();
        let root = select(&state, folder.path());
        let id = file_id(&state, &root, "file");
        let path = folder.path().to_owned();
        let result = with_hook(
            move |stage, relative| {
                if stage == Stage::BeforeCommit {
                    fs::write(path.join(relative), b"next").unwrap();
                }
            },
            || {
                if duplicate {
                    state.duplicate_file(&root.id, &id)
                } else {
                    state.create_file(&root.id, &root.root_id)
                }
            },
        );
        incomplete(result.unwrap_err());
        let target = if duplicate { "file copy" } else { "Untitled" };
        assert_eq!(fs::read(folder.path().join(target)).unwrap(), b"next");
    }
}

#[test]
fn source_hash_passes_detect_same_size_bytes_and_reject_short_or_long_input() {
    use cap_std::fs::Dir;
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("file"), b"body").unwrap();
    let directory = Dir::open_ambient_dir(folder.path(), cap_std::ambient_authority()).unwrap();
    let mut input = directory.open("file").unwrap();
    let first = creation_paths::stream(&mut input, None, 4).unwrap();
    fs::write(folder.path().join("file"), b"next").unwrap();
    assert_ne!(first, creation_paths::stream(&mut input, None, 4).unwrap());
    assert_eq!(
        creation_paths::stream(&mut input, None, 3)
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
    assert_eq!(
        creation_paths::stream(&mut input, None, 5)
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
}

#[test]
fn actual_read_only_output_handle_reports_write_failure_without_touching_old_bytes() {
    use cap_std::fs::Dir;
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("source"), b"new").unwrap();
    fs::write(folder.path().join("output"), b"keep").unwrap();
    let directory = Dir::open_ambient_dir(folder.path(), cap_std::ambient_authority()).unwrap();
    let mut input = directory.open("source").unwrap();
    let mut read_only_output = directory.open("output").unwrap();
    let error = creation_paths::stream(&mut input, Some(&mut read_only_output), 3).unwrap_err();
    assert_eq!(error.code, "io");
    assert_eq!(fs::read(folder.path().join("output")).unwrap(), b"keep");
}

#[test]
fn concurrent_creates_are_serialized_and_never_reuse_a_node_or_overwrite_a_name() {
    use std::sync::Arc;
    let folder = tempfile::tempdir().unwrap();
    let state = Arc::new(WorkspaceSessions::default());
    let root = select(&state, folder.path());
    let mut workers = Vec::new();
    for _ in 0..4 {
        let state = state.clone();
        let root = root.clone();
        workers.push(std::thread::spawn(move || {
            state.create_file(&root.id, &root.root_id).unwrap()
        }));
    }
    let mut ids = std::collections::HashSet::new();
    let mut names = std::collections::HashSet::new();
    for worker in workers {
        let result = worker.join().unwrap();
        assert!(ids.insert(result.entry.id));
        assert!(names.insert(result.entry.name));
    }
    assert_eq!(
        names,
        ["Untitled", "Untitled 2", "Untitled 3", "Untitled 4"]
            .into_iter()
            .map(String::from)
            .collect()
    );
    assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 4);
}

#[test]
fn a_pre_creation_directory_request_cannot_prune_the_returned_new_node() {
    let folder = tempfile::tempdir().unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let old = state.context(&root.id, &root.root_id, true).unwrap();
    let result = state.create_file(&root.id, &root.root_id).unwrap();
    {
        let mut session = state.lock().unwrap();
        assert_eq!(
            WorkspaceSessions::current(&mut session, &old)
                .err()
                .unwrap()
                .code,
            "workspaceChanged"
        );
    }
    let document = state
        .open_file(&FileSessions::default(), &root.id, &result.entry.id)
        .unwrap();
    assert_eq!(document.text, "");
    assert_eq!(entries(&state, &root)[0].id, result.entry.id);
}

#[cfg(unix)]
#[test]
fn source_replaced_by_fifo_is_rejected_without_opening_or_creating_a_destination() {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let folder = tempfile::tempdir().unwrap();
    let source = folder.path().join("source");
    fs::write(&source, b"body").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = file_id(&state, &root, "source");
    fs::rename(&source, folder.path().join("original-source")).unwrap();
    let path = CString::new(source.as_os_str().as_bytes()).unwrap();
    // This path belongs exclusively to this test's generated temporary directory.
    assert_eq!(unsafe { libc::mkfifo(path.as_ptr(), 0o600) }, 0);
    assert_eq!(
        state.duplicate_file(&root.id, &id).unwrap_err().code,
        "notFile"
    );
    assert!(!folder.path().join("source copy").exists());
}

#[cfg(unix)]
#[test]
fn symlink_source_and_conflict_never_follow_links_or_write_their_targets() {
    use std::os::unix::fs::symlink;
    let folder = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("keep"), b"outside").unwrap();
    fs::write(folder.path().join("file"), b"body").unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let id = file_id(&state, &root, "file");
    symlink(outside.path().join("keep"), folder.path().join("file copy")).unwrap();
    assert_eq!(
        state.duplicate_file(&root.id, &id).unwrap().entry.name,
        "file copy 2"
    );
    fs::rename(folder.path().join("file"), folder.path().join("old-file")).unwrap();
    symlink(outside.path().join("keep"), folder.path().join("file")).unwrap();
    assert_eq!(
        state.duplicate_file(&root.id, &id).unwrap_err().code,
        "workspaceLink"
    );
    assert_eq!(fs::read(outside.path().join("keep")).unwrap(), b"outside");
}

// Linux supports these native byte names. macOS APFS rejects this fixture with EILSEQ;
// pure byte preservation is tested separately without relying on a filesystem.
#[cfg(target_os = "linux")]
#[test]
fn non_utf8_copy_preserves_real_basename_and_distinct_opaque_identity() {
    use std::{ffi::OsString, os::unix::ffi::OsStringExt};
    let folder = tempfile::tempdir().unwrap();
    let name = OsString::from_vec(b"name\xff.txt".to_vec());
    fs::write(folder.path().join(&name), b"first").unwrap();
    fs::write(
        folder
            .path()
            .join(OsString::from_vec(b"name\xfe.txt".to_vec())),
        b"second",
    )
    .unwrap();
    let state = WorkspaceSessions::default();
    let root = select(&state, folder.path());
    let listed = entries(&state, &root);
    assert_eq!(listed.len(), 2);
    assert_eq!(listed[0].name, listed[1].name);
    assert_ne!(listed[0].id, listed[1].id);
    for entry in listed {
        let result = state.duplicate_file(&root.id, &entry.id).unwrap();
        assert_ne!(result.entry.id, entry.id);
    }
    assert_eq!(
        fs::read(
            folder
                .path()
                .join(OsString::from_vec(b"name\xff copy.txt".to_vec()))
        )
        .unwrap(),
        b"first"
    );
    assert_eq!(
        fs::read(
            folder
                .path()
                .join(OsString::from_vec(b"name\xfe copy.txt".to_vec()))
        )
        .unwrap(),
        b"second"
    );
}
