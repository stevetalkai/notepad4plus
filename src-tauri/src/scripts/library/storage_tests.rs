use super::storage::{DataFile, MAX_LIBRARY_BYTES};
use crate::files::FileError;
use std::{fs, path::PathBuf};

fn target() -> (tempfile::TempDir, PathBuf) {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("script-plugins.json");
    (root, path)
}

#[test]
fn absent_file_commit_creates_exact_bytes_and_second_write_checks_returned_stamp() {
    let (_root, path) = target();
    let (mut file, bytes) = DataFile::open(&path).unwrap();
    assert!(bytes.is_none() && file.version().is_none());
    file.write(b"first bytes").unwrap();
    let first = file.version().unwrap();
    file.write(b"second bytes").unwrap();
    assert_ne!(file.version().unwrap(), first);
    assert_eq!(fs::read(&path).unwrap(), b"second bytes");
    assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
}

#[test]
fn failed_staging_does_not_change_original_and_only_removes_its_owned_temporary() {
    let (_root, path) = target();
    fs::write(&path, b"original").unwrap();
    let unrelated = path.with_extension("user.tmp");
    fs::write(&unrelated, b"user temporary").unwrap();
    let (mut file, _) = DataFile::open(&path).unwrap();
    let version = file.version();
    let error = file
        .write_with_hook(b"new", |_| {
            Err(FileError::new(
                "scriptLibraryWrite",
                "injected before commit",
            ))
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryWrite");
    assert_eq!(file.version(), version);
    assert!(!file.poisoned);
    assert_eq!(fs::read(&path).unwrap(), b"original");
    assert_eq!(fs::read(&unrelated).unwrap(), b"user temporary");
    assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 2);
}

#[test]
fn file_created_after_missing_snapshot_is_never_overwritten() {
    let (_root, path) = target();
    let (mut file, _) = DataFile::open(&path).unwrap();
    let error = file
        .write_with_hook(b"our new file", |_| {
            fs::write(&path, b"another writer").unwrap();
            Ok(())
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryChanged");
    assert_eq!(fs::read(&path).unwrap(), b"another writer");
}

#[test]
fn in_place_edit_after_staging_is_rejected_before_commit() {
    let (_root, path) = target();
    fs::write(&path, b"original").unwrap();
    let (mut file, _) = DataFile::open(&path).unwrap();
    let error = file
        .write_with_hook(b"our replacement", |_| {
            fs::write(&path, b"external replacement").unwrap();
            Ok(())
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryChanged");
    assert_eq!(fs::read(&path).unwrap(), b"external replacement");
}

#[test]
fn temporary_bytes_are_rechecked_after_staging_without_changing_target() {
    let (_root, path) = target();
    fs::write(&path, b"original").unwrap();
    let (mut file, _) = DataFile::open(&path).unwrap();
    let error = file
        .write_with_hook(b"expected staging", |temporary| {
            fs::write(temporary, b"tampered staging").unwrap();
            Ok(())
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryChanged");
    assert_eq!(fs::read(&path).unwrap(), b"original");
    assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
}

#[test]
fn foreign_file_at_temporary_name_is_never_deleted_by_cleanup() {
    let (_root, path) = target();
    fs::write(&path, b"original").unwrap();
    let (mut file, _) = DataFile::open(&path).unwrap();
    let mut foreign_name = None;
    let error = file
        .write_with_hook(b"expected staging", |temporary| {
            fs::rename(temporary, temporary.with_extension("moved")).unwrap();
            fs::write(temporary, b"foreign staging name").unwrap();
            foreign_name = Some(temporary.to_path_buf());
            Ok(())
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryChanged");
    assert_eq!(fs::read(&path).unwrap(), b"original");
    assert_eq!(
        fs::read(foreign_name.unwrap()).unwrap(),
        b"foreign staging name"
    );
}

#[test]
fn special_directory_target_is_refused_without_replacing_it() {
    let (_root, path) = target();
    fs::create_dir(&path).unwrap();
    let error = match DataFile::open(&path) {
        Ok(_) => panic!("directory accepted"),
        Err(error) => error,
    };
    assert_eq!(error.code, "scriptLibraryUnavailable");
    assert!(path.is_dir());
}

#[test]
fn oversized_source_file_is_preserved_without_truncating_it() {
    let (_root, path) = target();
    fs::write(&path, b"initial").unwrap();
    let file = fs::OpenOptions::new().write(true).open(&path).unwrap();
    file.set_len(MAX_LIBRARY_BYTES + 1).unwrap();
    drop(file);
    let error = match DataFile::open(&path) {
        Ok(_) => panic!("oversized library accepted"),
        Err(error) => error,
    };
    assert_eq!(error.code, "scriptLibraryTooLarge");
    assert_eq!(fs::metadata(&path).unwrap().len(), MAX_LIBRARY_BYTES + 1);
}

#[cfg(unix)]
#[test]
fn moved_parent_and_same_named_replacement_parent_are_refused_before_commit() {
    let root = tempfile::tempdir().unwrap();
    let parent = root.path().join("data");
    fs::create_dir(&parent).unwrap();
    let path = parent.join("script-plugins.json");
    fs::write(&path, b"original").unwrap();
    let old = root.path().join("old-data");
    let (mut file, _) = DataFile::open(&path).unwrap();
    let error = file
        .write_with_hook(b"our replacement", |_| {
            fs::rename(&parent, &old).unwrap();
            fs::create_dir(&parent).unwrap();
            fs::write(&path, b"new parent contents").unwrap();
            Ok(())
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryChanged");
    assert_eq!(fs::read(&path).unwrap(), b"new parent contents");
    assert_eq!(
        fs::read(old.join("script-plugins.json")).unwrap(),
        b"original"
    );
    assert_eq!(fs::read_dir(old).unwrap().count(), 1);
}

#[cfg(unix)]
#[test]
fn substituted_target_link_is_not_followed_or_overwritten() {
    use std::os::unix::fs::symlink;
    let (root, path) = target();
    let outside = root.path().join("outside");
    fs::write(&outside, b"outside user data").unwrap();
    fs::write(&path, b"original").unwrap();
    let (mut file, _) = DataFile::open(&path).unwrap();
    let error = file
        .write_with_hook(b"our replacement", |_| {
            fs::rename(&path, path.with_extension("original")).unwrap();
            symlink(&outside, &path).unwrap();
            Ok(())
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryUnavailable");
    assert!(fs::symlink_metadata(&path).unwrap().is_symlink());
    assert_eq!(fs::read(outside).unwrap(), b"outside user data");
}

#[cfg(unix)]
#[test]
fn selected_parent_link_is_refused_without_creating_storage_in_link_target() {
    use std::os::unix::fs::symlink;
    let root = tempfile::tempdir().unwrap();
    let outside = root.path().join("outside");
    fs::create_dir(&outside).unwrap();
    let link = root.path().join("data");
    symlink(&outside, &link).unwrap();
    let error = match DataFile::open(&link.join("script-plugins.json")) {
        Ok(_) => panic!("parent link accepted"),
        Err(error) => error,
    };
    assert_eq!(error.code, "scriptLibraryUnavailable");
    assert_eq!(fs::read_dir(outside).unwrap().count(), 0);
}

#[cfg(unix)]
#[test]
fn fifo_storage_is_refused_without_blocking_a_read() {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let (_root, path) = target();
    let name = CString::new(path.as_os_str().as_bytes()).unwrap();
    // SAFETY: owned temporary test path and valid NUL-terminated spelling.
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
    let error = match DataFile::open(&path) {
        Ok(_) => panic!("FIFO accepted"),
        Err(error) => error,
    };
    assert_eq!(error.code, "scriptLibraryUnavailable");
}

#[cfg(unix)]
#[test]
fn readonly_original_and_readonly_parent_do_not_allow_commit() {
    use std::os::unix::fs::PermissionsExt;
    let (_root, path) = target();
    fs::write(&path, b"original").unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).unwrap();
    let (mut file, _) = DataFile::open(&path).unwrap();
    assert!(!file.writable());
    assert_eq!(
        file.write(b"changed").unwrap_err().code,
        "scriptLibraryWrite"
    );
    assert_eq!(fs::read(&path).unwrap(), b"original");
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
    let (mut file, _) = DataFile::open(&path).unwrap();
    let parent = path.parent().unwrap();
    fs::set_permissions(parent, fs::Permissions::from_mode(0o500)).unwrap();
    assert!(!file.writable());
    assert_eq!(
        file.write(b"changed").unwrap_err().code,
        "scriptLibraryWrite"
    );
    fs::set_permissions(parent, fs::Permissions::from_mode(0o700)).unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"original");
}

#[test]
fn post_commit_verification_failure_requires_reload_and_does_not_rollback_saved_bytes() {
    let (_root, path) = target();
    fs::write(&path, b"original").unwrap();
    let (mut file, _) = DataFile::open(&path).unwrap();
    let old_version = file.version();
    let error = file
        .write_with_hooks(
            b"committed replacement",
            |_| Ok(()),
            || {
                Err(FileError::new(
                    "scriptLibraryWrite",
                    "injected after physical commit",
                ))
            },
        )
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryWrite");
    assert!(file.poisoned && !file.writable());
    assert_eq!(file.version(), old_version);
    assert_eq!(fs::read(&path).unwrap(), b"committed replacement");
    assert_eq!(
        file.write(b"must not continue").unwrap_err().code,
        "scriptLibraryUnavailable"
    );
    let (mut refreshed, bytes) = DataFile::open(&path).unwrap();
    assert_eq!(bytes.unwrap(), b"committed replacement");
    refreshed.write(b"saved after confirmed reload").unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"saved after confirmed reload");
}

#[test]
fn exactly_64_mib_disk_snapshot_is_accepted_and_can_be_replaced_with_smaller_bytes() {
    let (_root, path) = target();
    fs::write(&path, b"first").unwrap();
    let original = fs::OpenOptions::new().write(true).open(&path).unwrap();
    original.set_len(MAX_LIBRARY_BYTES).unwrap();
    drop(original);
    let (mut file, bytes) = DataFile::open(&path).unwrap();
    assert_eq!(bytes.as_ref().unwrap().len() as u64, MAX_LIBRARY_BYTES);
    assert_eq!(&bytes.as_ref().unwrap()[..5], b"first");
    drop(bytes);
    file.write(b"smaller valid snapshot").unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"smaller valid snapshot");
}
