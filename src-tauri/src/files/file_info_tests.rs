use super::*;
use crate::files::storage;
use std::{fs, path::PathBuf};

fn fixture(bytes: &[u8]) -> (tempfile::TempDir, FileSessions, PathBuf) {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("file.txt");
    fs::write(&path, bytes).unwrap();
    let (record, _) = storage::read_document(&path, None).unwrap();
    let state = FileSessions::default();
    state.0.lock().unwrap().insert("test-id".into(), record);
    (directory, state, path)
}

fn info(state: &FileSessions) -> Result<FileInfo, FileError> {
    read_file_info_with_hook(state, "test-id", || {})
}

#[test]
fn checksums_match_known_vectors_and_camel_case_contract() {
    let (_directory, state, _) = fixture(b"abc");
    let result = info(&state).unwrap();
    assert_eq!(result.file_size_bytes, 3);
    assert_eq!(result.md5, "900150983cd24fb0d6963f7d28e17f72");
    assert_eq!(
        result.sha256,
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    assert_eq!(result.disk_version, result.sha256);
    let json = serde_json::to_value(result).unwrap();
    assert_eq!(json["fileSizeBytes"], 3);
    assert_eq!(json["id"], "test-id");
    assert_eq!(json["diskVersion"], json["sha256"]);
}

#[test]
fn empty_file_has_empty_bytes_hashes() {
    let (_directory, state, _) = fixture(b"");
    let result = info(&state).unwrap();
    assert_eq!(result.file_size_bytes, 0);
    assert_eq!(result.md5, "d41d8cd98f00b204e9800998ecf8427e");
    assert_eq!(
        result.sha256,
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
}

#[test]
fn bom_and_utf16_bytes_are_hashed_without_text_reencoding() {
    for bytes in [&b"\xef\xbb\xbfabc"[..], &b"\xff\xfea\0b\0c\0"[..]] {
        let (_directory, state, _) = fixture(bytes);
        let before = registered_record(&state, "test-id").unwrap();
        assert_eq!(before.saved_text.as_ref(), "abc");
        let result = info(&state).unwrap();
        assert_eq!(result.file_size_bytes, bytes.len() as u64);
        assert_eq!(result.md5, format!("{:x}", Md5::digest(bytes)));
        assert_eq!(result.sha256, format!("{:x}", Sha256::digest(bytes)));
        assert_ne!(result.md5, "900150983cd24fb0d6963f7d28e17f72");
        let after = registered_record(&state, "test-id").unwrap();
        assert_eq!(before.version, after.version);
        assert!(Arc::ptr_eq(&before.saved_text, &after.saved_text));
    }
}

#[test]
fn external_binary_content_is_current_disk_info_and_preserves_saved_baseline() {
    let (_directory, state, path) = fixture(b"old text");
    let before = registered_record(&state, "test-id").unwrap();
    let bytes = [0xff, 0x00, 0xfe, 0x81];
    fs::write(&path, bytes).unwrap();
    let result = info(&state).unwrap();
    assert_eq!(result.file_size_bytes, 4);
    assert_eq!(result.sha256, format!("{:x}", Sha256::digest(bytes)));
    let after = registered_record(&state, "test-id").unwrap();
    assert_eq!(before.version, after.version);
    assert_eq!(after.saved_text.as_ref(), "old text");
    assert!(Arc::ptr_eq(&before.saved_text, &after.saved_text));
    assert_eq!(fs::read(path).unwrap(), bytes);
}

#[test]
fn unknown_and_path_ids_are_rejected() {
    let (_directory, state, path) = fixture(b"abc");
    for id in ["unknown", path.to_str().unwrap()] {
        assert_eq!(
            read_file_info_with_hook(&state, id, || {})
                .unwrap_err()
                .code,
            "missingDocument"
        );
    }
}

#[test]
fn released_record_is_rejected_before_and_during_read() {
    let (_directory, state, _) = fixture(b"abc");
    let result = read_file_info_with_hook(&state, "test-id", || {
        state.0.lock().unwrap().remove("test-id");
    });
    assert_eq!(result.unwrap_err().code, "missingDocument");
    assert_eq!(info(&state).unwrap_err().code, "missingDocument");
}

#[test]
fn close_and_reopen_same_id_does_not_accept_old_request() {
    let (_directory, state, path) = fixture(b"abc");
    let result = read_file_info_with_hook(&state, "test-id", || {
        let (replacement, _) = storage::read_document(&path, None).unwrap();
        state
            .0
            .lock()
            .unwrap()
            .insert("test-id".into(), replacement);
    });
    assert_eq!(result.unwrap_err().code, "documentChanged");
}

#[test]
fn saved_record_encoding_or_path_change_during_read_is_rejected() {
    for field in ["version", "encoding", "path", "bom"] {
        let (_directory, state, _) = fixture(b"abc");
        let result = read_file_info_with_hook(&state, "test-id", || {
            let mut records = state.0.lock().unwrap();
            let record = records.get_mut("test-id").unwrap();
            match field {
                "version" => record.version = "new".into(),
                "encoding" => record.encoding = "latin-1".into(),
                "path" => record.path = record.path.with_file_name("another.txt"),
                "bom" => record.bom = !record.bom,
                _ => unreachable!(),
            }
        });
        assert_eq!(result.unwrap_err().code, "documentChanged");
    }
}

#[test]
fn same_size_external_change_between_passes_is_rejected() {
    let (_directory, state, path) = fixture(b"abc");
    let result = read_file_info_with_hook(&state, "test-id", || {
        fs::write(&path, b"xyz").unwrap();
    });
    assert_eq!(result.unwrap_err().code, "externalChange");
}

#[test]
fn deletion_during_read_does_not_return_hashes() {
    let (_directory, state, path) = fixture(b"abc");
    let result = read_file_info_with_hook(&state, "test-id", || {
        fs::remove_file(&path).unwrap();
    });
    assert_eq!(result.unwrap_err().code, "io");
}

#[test]
fn directory_in_place_of_registered_file_is_rejected() {
    let (_directory, state, path) = fixture(b"abc");
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    assert_eq!(info(&state).unwrap_err().code, "notFile");
}

#[test]
fn externally_grown_file_over_open_limit_is_fully_hashed_with_fixed_memory() {
    let (_directory, state, path) = fixture(b"abc");
    let size = crate::files::MAX_FILE_BYTES + 1;
    OpenOptions::new()
        .write(true)
        .open(path)
        .unwrap()
        .set_len(size)
        .unwrap();
    let result = info(&state).unwrap();
    let mut expected_md5 = Md5::new();
    let mut expected_sha256 = Sha256::new();
    expected_md5.update(b"abc");
    expected_sha256.update(b"abc");
    let zeros = [0u8; 64 * 1024];
    let mut remaining = size - 3;
    while remaining > 0 {
        let count = remaining.min(zeros.len() as u64) as usize;
        expected_md5.update(&zeros[..count]);
        expected_sha256.update(&zeros[..count]);
        remaining -= count as u64;
    }
    assert_eq!(result.file_size_bytes, size);
    assert_eq!(result.md5, format!("{:x}", expected_md5.finalize()));
    assert_eq!(result.sha256, format!("{:x}", expected_sha256.finalize()));
    assert_eq!(
        registered_record(&state, "test-id")
            .unwrap()
            .saved_text
            .as_ref(),
        "abc"
    );
}

#[test]
fn readonly_files_can_be_hashed_and_permissions_are_not_changed() {
    let (_directory, state, path) = fixture(b"abc");
    let original = fs::metadata(&path).unwrap().permissions();
    let mut readonly = original.clone();
    readonly.set_readonly(true);
    fs::set_permissions(&path, readonly).unwrap();
    assert_eq!(info(&state).unwrap().file_size_bytes, 3);
    assert!(fs::metadata(&path).unwrap().permissions().readonly());
    fs::set_permissions(&path, original).unwrap();
}

#[cfg(unix)]
#[test]
fn fifo_in_place_of_registered_file_is_rejected_without_opening_it() {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let (_directory, state, path) = fixture(b"abc");
    fs::remove_file(&path).unwrap();
    let name = CString::new(path.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
    assert_eq!(info(&state).unwrap_err().code, "notFile");
}
