use super::{storage, stream};
use std::{
    fs::{self, File},
    io::Write,
    path::Path,
};
const MIB: u64 = 1024 * 1024;

#[test]
fn stream_threshold_uses_the_filename_and_disk_bytes() {
    assert!(!stream::uses_stream(Path::new("trace.LOG"), 16 * MIB - 1));
    assert!(stream::uses_stream(Path::new("trace.LOG"), 16 * MIB));
    assert!(!stream::uses_stream(Path::new("data.txt"), 32 * MIB));
    assert!(stream::uses_stream(Path::new("data.txt"), 32 * MIB + 1));
    assert!(!stream::uses_stream(Path::new("photo.png"), 80 * MIB));
}

#[test]
fn actual_utf8_log_can_be_read_across_a_split_scalar_and_rejects_edits() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("reader.log");
    let mut file = File::create(&path).unwrap();
    file.write_all(&vec![b'x'; 2 * MIB as usize - 1]).unwrap();
    file.write_all("中文 ERROR\r\n".as_bytes()).unwrap();
    for _ in 0..14 {
        file.write_all(&vec![b'a'; MIB as usize]).unwrap();
    }
    drop(file);
    let (record, text) = storage::read_document(&path, None).unwrap();
    assert_eq!(record.encoding, "utf-8");
    assert!(text.is_empty() && record.saved_text.is_empty());
    let stream = record.stream.unwrap();
    assert_eq!(stream.range(2 * MIB - 1, 6).unwrap(), "中文".as_bytes());
    assert!(stream.range(stream.bytes - 1, 2).is_err());
    assert_eq!(
        storage::current_version(&path).unwrap().as_ref(),
        Some(&record.version)
    );
    fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .unwrap()
        .write_all(b"!")
        .unwrap();
    assert_eq!(stream.range(0, 10).unwrap_err().code, "externalChange");
}

#[test]
fn utf16_and_legacy_logs_keep_their_encoding_after_an_ascii_header() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("utf16.log");
    let mut file = File::create(&path).unwrap();
    file.write_all(&[0xfe, 0xff, 0, 65]).unwrap();
    file.set_len(16 * MIB).unwrap();
    drop(file);
    let (record, _) = storage::read_document(&path, None).unwrap();
    assert_eq!(record.encoding, "utf-16be");
    assert!(record.bom);
    let other = dir.path().join("legacy.log");
    let mut file = File::create(&other).unwrap();
    file.write_all(&vec![b'A'; 256 * 1024]).unwrap();
    let chunk = super::codec::encode(
        &"中文信息 日志等级 警告 处理失败。\n".repeat(9000),
        "gbk",
        false,
    )
    .unwrap();
    while file.metadata().unwrap().len() < 16 * MIB {
        file.write_all(&chunk).unwrap();
    }
    drop(file);
    let (record, _) = storage::read_document(&other, None).unwrap();
    assert!(matches!(record.encoding.as_str(), "gbk" | "gb18030"));
}
