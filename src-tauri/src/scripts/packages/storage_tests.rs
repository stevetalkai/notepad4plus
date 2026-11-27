use super::{
    format,
    format_tests::{fixture, user},
    storage,
};
use crate::{files::FileError, scripts::library::PackageFile};
use std::{fs, time::SystemTime};

#[test]
fn real_temporary_package_roundtrip_preserves_unicode_bom_text_eol_and_metadata() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("示例.nppscript");
    let plugin = user("\u{feff}// cafe\u{301} 👩‍👩‍👧‍👦\r\nfunction run(ctx) { return ctx.text; }\r\n");
    let bytes = format::encode(&plugin, SystemTime::UNIX_EPOCH).unwrap();
    let written = storage::write_chosen(Some(&path), &bytes).unwrap().unwrap();
    assert_eq!(written.file_name, "示例.nppscript");
    let read = storage::read_chosen(Some(&path)).unwrap().unwrap();
    assert_eq!(read.source, plugin.source);
    assert_eq!(read.name, plugin.name);
    assert_eq!(read.summary, plugin.summary);
    assert_eq!(read.category_raw_value, "lineOps");
    assert_eq!(read.exported_at, "1970-01-01T00:00:00Z");
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
}

#[test]
fn cancelled_picker_or_save_never_reads_or_writes_any_file() {
    assert!(storage::read_chosen(None).unwrap().is_none());
    assert!(storage::write_chosen(None, b"not even a package")
        .unwrap()
        .is_none());
}

#[test]
fn read_does_not_modify_package_or_create_missing_parent() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("readonly-import.nppscript");
    let bytes = fixture("source that must never execute");
    fs::write(&path, &bytes).unwrap();
    let before = fs::metadata(&path).unwrap().modified().unwrap();
    assert!(storage::read_chosen(Some(&path)).unwrap().is_some());
    assert_eq!(fs::read(&path).unwrap(), bytes);
    assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), before);
    let missing = root.path().join("not-created").join("missing.nppscript");
    assert_eq!(
        storage::read_chosen(Some(&missing)).unwrap_err().code,
        "scriptPackageRead"
    );
    assert!(!missing.parent().unwrap().exists());
    assert!(storage::write_chosen(Some(&missing), &bytes).is_err());
    assert!(!missing.parent().unwrap().exists());
}

#[test]
fn invalid_and_pipeline_packages_stay_byte_for_byte_unchanged() {
    let root = tempfile::tempdir().unwrap();
    for (name, bytes, code) in [
        (
            "bad.nppscript",
            b"{bad JSON".as_slice(),
            "scriptPackageInvalid",
        ),
        (
            "pipeline.nppscript",
            b"{\"kind\":\"pipeline\"}",
            "scriptPackageUnsupported",
        ),
    ] {
        let path = root.path().join(name);
        fs::write(&path, bytes).unwrap();
        assert_eq!(storage::read_chosen(Some(&path)).unwrap_err().code, code);
        assert_eq!(fs::read(path).unwrap(), bytes);
    }
}

#[test]
fn missing_chosen_file_and_special_directory_are_not_replaced_during_import() {
    let root = tempfile::tempdir().unwrap();
    let missing = root.path().join("missing.nppscript");
    assert_eq!(
        storage::read_chosen(Some(&missing)).unwrap_err().code,
        "scriptPackageRead"
    );
    let directory = root.path().join("directory.nppscript");
    fs::create_dir(&directory).unwrap();
    assert_eq!(
        storage::read_chosen(Some(&directory)).unwrap_err().code,
        "scriptPackageUnavailable"
    );
    assert!(directory.is_dir());
}

#[test]
fn overwrite_only_replaces_target_snapshot_and_keeps_other_files() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("replace.nppscript");
    fs::write(&path, fixture("old source")).unwrap();
    let other = root.path().join("other.nppscript");
    fs::write(&other, b"another user's file").unwrap();
    let bytes = fixture("new source");
    storage::write_chosen(Some(&path), &bytes).unwrap();
    assert_eq!(
        storage::read_chosen(Some(&path)).unwrap().unwrap().source,
        "new source"
    );
    assert_eq!(fs::read(other).unwrap(), b"another user's file");
}

#[test]
fn external_target_edit_after_dialog_snapshot_is_rejected_before_commit() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("target.nppscript");
    fs::write(&path, fixture("original")).unwrap();
    let (mut target, _) = PackageFile::open(&path).unwrap();
    let external = fixture("external contents");
    let error = target
        .write_before_commit(&fixture("our output"), |_| {
            fs::write(&path, &external).unwrap();
            Ok(())
        })
        .unwrap_err();
    assert_eq!(storage::package_error(error).code, "scriptPackageChanged");
    assert_eq!(fs::read(path).unwrap(), external);
}

#[test]
fn same_bytes_target_inode_replacement_is_rejected_before_commit() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("target.nppscript");
    let original = fixture("original");
    fs::write(&path, &original).unwrap();
    let (mut target, _) = PackageFile::open(&path).unwrap();
    let error = target
        .write_before_commit(&fixture("our output"), |_| {
            let replacement = root.path().join("external.nppscript");
            fs::write(&replacement, &original).unwrap();
            fs::rename(replacement, &path).unwrap();
            Ok(())
        })
        .unwrap_err();
    assert_eq!(storage::package_error(error).code, "scriptPackageChanged");
    assert_eq!(fs::read(path).unwrap(), original);
}

#[test]
fn staged_io_failure_preserves_existing_package_and_cleans_owned_temporary() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("target.nppscript");
    let original = fixture("original");
    fs::write(&path, &original).unwrap();
    let (mut target, _) = PackageFile::open(&path).unwrap();
    let error = target
        .write_before_commit(&fixture("not committed"), |_| {
            Err(FileError::new("scriptLibraryWrite", "injected failure"))
        })
        .unwrap_err();
    assert_eq!(storage::package_error(error).code, "scriptPackageWrite");
    assert_eq!(fs::read(path).unwrap(), original);
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
}

#[test]
fn package_byte_bound_is_independent_of_script_execution_character_bound() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("oversized.nppscript");
    fs::write(&path, b"keep").unwrap();
    let file = fs::OpenOptions::new().write(true).open(&path).unwrap();
    file.set_len(format::MAX_PACKAGE_BYTES as u64 + 1).unwrap();
    drop(file);
    assert_eq!(
        storage::read_chosen(Some(&path)).unwrap_err().code,
        "scriptPackageTooLarge"
    );
    assert_eq!(
        fs::metadata(&path).unwrap().len(),
        format::MAX_PACKAGE_BYTES as u64 + 1
    );
    let long_source = "x".repeat(format::MAX_PACKAGE_BYTES);
    assert_eq!(
        format::encode(&user(&long_source), SystemTime::UNIX_EPOCH)
            .unwrap_err()
            .code,
        "scriptPackageTooLarge"
    );
}

#[cfg(unix)]
#[test]
fn readonly_package_can_be_read_but_cannot_be_overwritten() {
    use std::os::unix::fs::PermissionsExt;
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("readonly.nppscript");
    let original = fixture("original");
    fs::write(&path, &original).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).unwrap();
    assert_eq!(
        storage::read_chosen(Some(&path)).unwrap().unwrap().source,
        "original"
    );
    assert_eq!(
        storage::write_chosen(Some(&path), &fixture("new"))
            .unwrap_err()
            .code,
        "scriptPackageWrite"
    );
    assert_eq!(fs::read(&path).unwrap(), original);
    fs::set_permissions(path, fs::Permissions::from_mode(0o600)).unwrap();
}

#[cfg(unix)]
#[test]
fn linked_package_and_linked_parent_cannot_read_or_overwrite_other_targets() {
    use std::os::unix::fs::symlink;
    let root = tempfile::tempdir().unwrap();
    let target = root.path().join("valuable.nppscript");
    let original = fixture("outside source");
    fs::write(&target, &original).unwrap();
    let link = root.path().join("link.nppscript");
    symlink(&target, &link).unwrap();
    assert_eq!(
        storage::read_chosen(Some(&link)).unwrap_err().code,
        "scriptPackageUnavailable"
    );
    assert_eq!(
        storage::write_chosen(Some(&link), &fixture("our output"))
            .unwrap_err()
            .code,
        "scriptPackageUnavailable"
    );
    assert_eq!(fs::read(&target).unwrap(), original);
    let parent = root.path().join("linked-parent");
    symlink(root.path(), &parent).unwrap();
    assert!(storage::read_chosen(Some(&parent.join("valuable.nppscript"))).is_err());
    assert!(
        storage::write_chosen(Some(&parent.join("new.nppscript")), &fixture("our output")).is_err()
    );
    assert!(!root.path().join("new.nppscript").exists());
}

#[cfg(unix)]
#[test]
fn parent_replacement_before_export_commit_does_not_write_into_new_parent() {
    let root = tempfile::tempdir().unwrap();
    let parent = root.path().join("chosen");
    fs::create_dir(&parent).unwrap();
    let path = parent.join("target.nppscript");
    let original = fixture("original");
    fs::write(&path, &original).unwrap();
    let (mut target, _) = PackageFile::open(&path).unwrap();
    let old_parent = root.path().join("moved");
    let external = fixture("new parent source");
    let error = target
        .write_before_commit(&fixture("our output"), |_| {
            fs::rename(&parent, &old_parent).unwrap();
            fs::create_dir(&parent).unwrap();
            fs::write(&path, &external).unwrap();
            Ok(())
        })
        .unwrap_err();
    assert_eq!(storage::package_error(error).code, "scriptPackageChanged");
    assert_eq!(fs::read(path).unwrap(), external);
    assert_eq!(
        fs::read(old_parent.join("target.nppscript")).unwrap(),
        original
    );
}

#[cfg(unix)]
#[test]
fn fifo_package_is_rejected_without_waiting_for_another_process() {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("fifo.nppscript");
    let spelling = CString::new(path.as_os_str().as_bytes()).unwrap();
    // SAFETY: NUL-terminated spelling of an owned temporary test path.
    assert_eq!(unsafe { libc::mkfifo(spelling.as_ptr(), 0o600) }, 0);
    assert_eq!(
        storage::read_chosen(Some(&path)).unwrap_err().code,
        "scriptPackageUnavailable"
    );
}
