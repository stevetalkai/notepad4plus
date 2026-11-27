use super::{codec, storage::*};
use std::fs::{self, File};

#[test]
fn saves_real_file_preserving_utf16_and_crlf() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("中文.txt");
    fs::write(
        &path,
        codec::encode("第一行\r\n", "utf-16le", true).unwrap(),
    )
    .unwrap();
    let (record, _) = read_document(&path, None).unwrap();
    write_document(
        &path,
        "第二行😀\r\n",
        &record.encoding,
        Some(&record.version),
    )
    .unwrap();
    assert_eq!(
        fs::read(&path).unwrap(),
        codec::encode("第二行😀\r\n", "utf-16le", true).unwrap()
    );
}

#[test]
fn external_change_and_deleted_file_are_not_overwritten() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("file.txt");
    fs::write(&path, "original").unwrap();
    let (record, _) = read_document(&path, None).unwrap();
    fs::write(&path, "外部的新内容").unwrap();
    assert_eq!(
        write_document(&path, "mine", "utf-8", Some(&record.version))
            .unwrap_err()
            .code,
        "externalChange"
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "外部的新内容");
    fs::remove_file(&path).unwrap();
    assert!(write_document(&path, "mine", "utf-8", Some(&record.version)).is_err());
    assert!(!path.exists());
}

#[test]
fn readonly_and_invalid_encoding_leave_original_unchanged() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("file.txt");
    fs::write(&path, "original").unwrap();
    let (record, _) = read_document(&path, None).unwrap();
    assert!(write_document(&path, "mine", "unknown", Some(&record.version)).is_err());
    let original_permissions = fs::metadata(&path).unwrap().permissions();
    let mut permissions = original_permissions.clone();
    permissions.set_readonly(true);
    fs::set_permissions(&path, permissions).unwrap();
    assert_eq!(
        write_document(&path, "mine", "utf-8", Some(&record.version))
            .unwrap_err()
            .code,
        "readOnly"
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "original");
    fs::set_permissions(&path, original_permissions).unwrap();
}

#[test]
fn refuses_more_than_2_gib_before_reading_contents() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("large.txt");
    File::create(&path)
        .unwrap()
        .set_len(super::stream::MAX_BYTES + 1)
        .unwrap();
    assert_eq!(
        read_document(&path, None).unwrap_err().code,
        "documentTooLarge"
    );
}

#[test]
fn repeated_saves_preserve_destination_markers_and_bytes() {
    let folder = tempfile::tempdir().unwrap();
    for encoding in ["utf-8", "utf-16le", "utf-16be", "windows-1252"] {
        for bom in [false, true] {
            let path = folder.path().join(format!("{encoding}-{bom}.txt"));
            let bytes = codec::encode("café\r\n", encoding, bom).unwrap();
            fs::write(&path, &bytes).unwrap();
            for _ in 0..3 {
                let (record, text) = read_document(&path, None).unwrap();
                let written =
                    write_document(&path, &text, &record.encoding, Some(&record.version)).unwrap();
                assert_eq!(written.bom, record.bom);
                assert_eq!(fs::read(&path).unwrap(), bytes);
            }
        }
    }
    for encoding in ["utf-8", "utf-16le", "utf-16be"] {
        let path = folder.path().join(format!("new-{encoding}.txt"));
        let written = write_document(&path, "中文", encoding, None).unwrap();
        assert_eq!(written.bom, encoding != "utf-8");
        let (record, text) = read_document(&path, None).unwrap();
        assert_eq!(record.encoding, encoding);
        assert_eq!(text, "中文");
    }
}

#[test]
fn explicit_decoding_never_writes_and_unrepresentable_text_preserves_original() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("gbk.txt");
    let original = codec::encode("中文测试 简体 Windows", "gbk", false).unwrap();
    fs::write(&path, &original).unwrap();
    let (_, wrong_text) = read_document(&path, Some("windows-1252")).unwrap();
    assert_ne!(wrong_text, "中文测试 简体 Windows");
    let (record, text) = read_document(&path, Some("gbk")).unwrap();
    assert_eq!(text, "中文测试 简体 Windows");
    assert_eq!(fs::read(&path).unwrap(), original);
    assert_eq!(
        write_document(&path, "😀", "gbk", Some(&record.version))
            .unwrap_err()
            .code,
        "unrepresentable"
    );
    assert_eq!(fs::read(&path).unwrap(), original);
}

#[cfg(unix)]
#[test]
fn fifo_is_rejected_without_waiting_for_a_writer() {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("pipe");
    let name = CString::new(path.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
    assert_eq!(read_document(&path, None).unwrap_err().code, "notFile");
    assert_eq!(current_version(&path).unwrap_err().code, "notFile");
    assert_eq!(
        write_document(&path, "text", "utf-8", None)
            .unwrap_err()
            .code,
        "notFile"
    );
}
