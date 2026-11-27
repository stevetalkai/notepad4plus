use super::{metadata, storage, ClipboardError, ClipboardText, MAX_CLIPBOARD_BYTES};
use std::cell::{Cell, RefCell};
use storage::{Backend, Snapshot};

#[derive(Default)]
struct FakeBackend {
    value: RefCell<Snapshot>,
    changed: RefCell<Option<Snapshot>>,
    reads: Cell<usize>,
    writes: Cell<usize>,
    fail_read: bool,
    fail_write: bool,
    skip_block: bool,
    preserve_markers: bool,
    change_written_text: bool,
}

impl Backend for FakeBackend {
    fn snapshot(&self) -> Result<Snapshot, ClipboardError> {
        if self.fail_read {
            return Err(ClipboardError::new("clipboardRead", "test read failure"));
        }
        let read = self.reads.get();
        self.reads.set(read + 1);
        if read > 0 {
            if let Some(changed) = self.changed.borrow().as_ref() {
                return Ok(changed.clone());
            }
        }
        Ok(self.value.borrow().clone())
    }

    fn write(&self, request: &ClipboardText) -> Result<(), ClipboardError> {
        self.writes.set(self.writes.get() + 1);
        if self.fail_write {
            return Err(ClipboardError::new("clipboardWrite", "test write failure"));
        }
        let mut value = self.value.borrow_mut();
        value.text = Some(if self.change_written_text {
            "different text".to_owned()
        } else {
            request.text.clone()
        });
        if !self.preserve_markers {
            value.legacy = request
                .column_block_line_count
                .map(|rows| rows.to_string().into_bytes());
            value.block = request.column_block_line_count.and_then(|rows| {
                (!self.skip_block).then(|| {
                    serde_json::to_vec(&metadata::block_metadata(&request.text, rows)).unwrap()
                })
            });
        }
        Ok(())
    }
}

fn request(text: &str, rows: Option<u32>) -> ClipboardText {
    ClipboardText {
        text: text.to_owned(),
        column_block_line_count: rows,
    }
}

#[test]
fn app_state_does_not_initialize_system_clipboard() {
    #[cfg(not(target_os = "linux"))]
    assert!(super::NativeClipboard::default()
        .0
        .lock()
        .unwrap()
        .is_none());
    #[cfg(target_os = "linux")]
    assert!(!super::NativeClipboard::default()
        .0
        .load(std::sync::atomic::Ordering::Acquire));
}

#[test]
fn row_count_preserves_blank_rows_and_all_newline_types() {
    for text in ["a\nb", "a\rb", "a\r\nb", "a\nb\n", "a\rb\r", "a\r\nb\r\n"] {
        assert!(metadata::valid_rows(text, 2));
    }
    assert!(metadata::valid_rows("\n\nx", 3));
    assert!(metadata::valid_rows("a\r\nb\rc\nd", 4));
    assert!(!metadata::valid_rows("a\nb", 3));
    assert!(!metadata::valid_rows("a\nb", 0));
    assert!(!metadata::valid_rows("a\nb", u32::MAX));
    assert!(!metadata::valid_rows("", 2));
}

#[test]
fn legacy_numeric_marker_is_compatible_and_malformed_marker_is_ordinary_text() {
    assert_eq!(metadata::read_rows("a\rb", Some(b"2"), None), Some(2));
    assert_eq!(metadata::read_rows("a\nb", Some(b"2\0\0"), None), Some(2));
    for value in [b"x".as_slice(), b"1", b"3", b"-2", b"4294967295"] {
        assert_eq!(metadata::read_rows("a\nb", Some(value), None), None);
    }
    assert_eq!(
        metadata::read_rows("a\nb", Some(&vec![b'2'; 1025]), None),
        None
    );
}

#[test]
fn hash_marker_prevents_text_mismatch_and_does_not_fall_back_to_legacy() {
    let block = serde_json::to_vec(&metadata::block_metadata("a\nb", 2)).unwrap();
    assert_eq!(
        metadata::read_rows("a\nb", Some(b"2"), Some(&block)),
        Some(2)
    );
    assert_eq!(metadata::read_rows("x\ny", Some(b"2"), Some(&block)), None);
    assert_eq!(
        metadata::read_rows("a\nb", Some(b"2"), Some(b"broken")),
        None
    );
    let mut unknown_version = metadata::block_metadata("a\nb", 2);
    unknown_version.version = 2;
    let block = serde_json::to_vec(&unknown_version).unwrap();
    assert_eq!(metadata::read_rows("a\nb", Some(b"2"), Some(&block)), None);
}

#[test]
fn missing_plain_text_does_not_paste_metadata_as_text() {
    let backend = FakeBackend {
        value: RefCell::new(Snapshot {
            legacy: Some(b"2".to_vec()),
            ..Snapshot::default()
        }),
        ..FakeBackend::default()
    };
    assert_eq!(storage::read(&backend).unwrap(), request("", None));
}

#[test]
fn read_failure_and_changes_are_reported() {
    let backend = FakeBackend {
        fail_read: true,
        ..FakeBackend::default()
    };
    assert_eq!(storage::read(&backend).unwrap_err().code, "clipboardRead");
    let backend = FakeBackend {
        value: RefCell::new(Snapshot {
            text: Some("a\nb".to_owned()),
            legacy: Some(b"2".to_vec()),
            ..Snapshot::default()
        }),
        changed: RefCell::new(Some(Snapshot {
            text: Some("a\nb".to_owned()),
            ..Snapshot::default()
        })),
        ..FakeBackend::default()
    };
    assert_eq!(
        storage::read(&backend).unwrap_err().code,
        "clipboardChanged"
    );
}

#[test]
fn write_is_acknowledged_only_after_text_and_both_markers_are_verified() {
    let backend = FakeBackend::default();
    let block = request("first\n\nlast ", Some(3));
    assert_eq!(storage::write(&backend, &block).unwrap(), block);
    assert_eq!(storage::read(&backend).unwrap(), block);
    assert_eq!(backend.writes.get(), 1);
    assert_eq!(
        storage::write(&backend, &request("plain", None)).unwrap(),
        request("plain", None)
    );
    assert!(backend.value.borrow().legacy.is_none());
    assert!(backend.value.borrow().block.is_none());
}

#[test]
fn partial_write_and_backend_write_failure_are_not_success() {
    for backend in [
        FakeBackend {
            skip_block: true,
            ..FakeBackend::default()
        },
        FakeBackend {
            fail_write: true,
            ..FakeBackend::default()
        },
        FakeBackend {
            change_written_text: true,
            ..FakeBackend::default()
        },
        FakeBackend {
            fail_read: true,
            ..FakeBackend::default()
        },
    ] {
        assert_eq!(
            storage::write(&backend, &request("a\nb", Some(2)))
                .unwrap_err()
                .code,
            "clipboardWrite"
        );
    }
}

#[test]
fn plain_copy_must_remove_previous_column_markers() {
    let backend = FakeBackend {
        value: RefCell::new(Snapshot {
            legacy: Some(b"2".to_vec()),
            ..Snapshot::default()
        }),
        preserve_markers: true,
        ..FakeBackend::default()
    };
    assert_eq!(
        storage::write(&backend, &request("plain", None))
            .unwrap_err()
            .code,
        "clipboardWrite"
    );
}

#[test]
fn oversize_and_invalid_column_request_do_not_write() {
    let backend = FakeBackend::default();
    assert_eq!(
        storage::write(&backend, &request("", None))
            .unwrap_err()
            .code,
        "clipboardWrite"
    );
    assert_eq!(
        storage::write(&backend, &request("single", Some(2)))
            .unwrap_err()
            .code,
        "clipboardWrite"
    );
    let oversized = ClipboardText {
        text: "界".repeat(MAX_CLIPBOARD_BYTES / 3 + 1),
        column_block_line_count: None,
    };
    assert_eq!(
        storage::write(&backend, &oversized).unwrap_err().code,
        "clipboardTooLarge"
    );
    assert_eq!(backend.writes.get(), 0);
    assert!(metadata::check_size(&"a".repeat(MAX_CLIPBOARD_BYTES)).is_ok());
}

#[test]
fn linux_plain_format_selection_never_reads_html_or_files() {
    use super::text_formats::{select, TextEncoding};
    let formats = ["text/html", "text/uri-list", "text/plain"].map(str::to_owned);
    assert_eq!(
        select(&formats, false),
        Some(("text/plain", TextEncoding::Utf8))
    );
    let formats = [
        "text/plain",
        "text/plain; charset=UTF-8",
        "STRING",
        "UTF8_STRING",
    ]
    .map(str::to_owned);
    assert_eq!(
        select(&formats, true),
        Some(("UTF8_STRING", TextEncoding::Utf8))
    );
    let formats = [
        "text/html",
        "text/uri-list",
        "text/plain;charset=iso-8859-1",
        "text/plainx",
    ]
    .map(str::to_owned);
    assert_eq!(select(&formats, true), None);
    assert_eq!(select(&["STRING".to_owned()], false), None);
    assert_eq!(
        select(&["STRING".to_owned()], true),
        Some(("STRING", TextEncoding::Latin1))
    );
}

#[test]
fn x11_string_decodes_latin1_and_invalid_utf8_is_a_read_failure() {
    use super::text_formats::{decode, TextEncoding};
    assert_eq!(
        decode(vec![b'c', b'a', b'f', 0xe9], TextEncoding::Latin1).unwrap(),
        "café"
    );
    assert_eq!(
        decode("中文".as_bytes().to_vec(), TextEncoding::Utf8).unwrap(),
        "中文"
    );
    assert_eq!(
        decode(vec![0xe9], TextEncoding::Utf8).unwrap_err().code,
        "clipboardRead"
    );
}

#[test]
fn x11_copy_offers_plain_mime_and_only_lossless_latin1() {
    use super::linux_data::{offered_data, OfferedData};
    let contents = offered_data(&request("café", None)).unwrap();
    let read = |name: &str, contents: &[OfferedData]| {
        contents
            .iter()
            .find(|content| content.format == name)
            .map(|content| content.bytes.to_vec())
    };
    assert_eq!(
        read("text/plain", &contents),
        Some("café".as_bytes().to_vec())
    );
    assert_eq!(
        read("text/plain;charset=utf-8", &contents),
        Some("café".as_bytes().to_vec())
    );
    assert_eq!(
        read("STRING", &contents),
        Some(vec![b'c', b'a', b'f', 0xe9])
    );
    let contents = offered_data(&request("中文", None)).unwrap();
    assert_eq!(read("STRING", &contents), None);
}

#[test]
fn linux_backend_uses_the_window_display_and_rejects_unknown_backends() {
    use super::linux_data::DisplayBackend;
    assert_eq!(
        DisplayBackend::from_type_name("GdkWaylandDisplay").unwrap(),
        DisplayBackend::Wayland
    );
    assert_eq!(
        DisplayBackend::from_type_name("GdkX11Display").unwrap(),
        DisplayBackend::X11
    );
    for name in ["", "wayland-0", "GdkBroadwayDisplay", "GdkDisplay"] {
        assert_eq!(
            DisplayBackend::from_type_name(name).unwrap_err().code,
            "clipboardUnavailable"
        );
    }
}

#[test]
fn linux_offer_contains_exact_text_and_compatible_markers_without_html_or_files() {
    use super::linux_data::offered_data;
    use std::sync::Arc;
    let request = request("甲\r\n\r\n乙 ", Some(3));
    let data = offered_data(&request).unwrap();
    let bytes = |name| {
        data.iter()
            .find(|item| item.format == name)
            .unwrap()
            .bytes
            .as_ref()
    };
    assert_eq!(bytes("UTF8_STRING"), request.text.as_bytes());
    assert_eq!(bytes("text/plain;charset=utf-8"), request.text.as_bytes());
    assert_eq!(bytes("text/plain"), request.text.as_bytes());
    assert!(Arc::ptr_eq(&data[0].bytes, &data[1].bytes));
    assert_eq!(bytes(super::LEGACY_FORMAT), b"3");
    assert_eq!(
        metadata::read_rows(
            &request.text,
            Some(bytes(super::LEGACY_FORMAT)),
            Some(bytes(super::BLOCK_FORMAT))
        ),
        Some(3)
    );
    assert!(!data
        .iter()
        .any(|item| ["text/html", "text/uri-list", "STRING"].contains(&item.format)));
}

#[test]
fn linux_plain_offer_drops_markers_and_invalid_copy_is_rejected_before_set() {
    use super::linux_data::offered_data;
    let data = offered_data(&request("plain", None)).unwrap();
    assert!(!data
        .iter()
        .any(|item| [super::LEGACY_FORMAT, super::BLOCK_FORMAT].contains(&item.format)));
    assert_eq!(
        offered_data(&request("", None)).err().unwrap().code,
        "clipboardWrite"
    );
    assert_eq!(
        offered_data(&request("one", Some(2))).err().unwrap().code,
        "clipboardWrite"
    );
}

#[test]
fn linux_transfer_rejects_failure_and_oversize_before_copying_data() {
    use super::linux_data::check_transfer_length;
    assert_eq!(check_transfer_length(0, 1024).unwrap(), 0);
    assert_eq!(check_transfer_length(1024, 1024).unwrap(), 1024);
    assert_eq!(
        check_transfer_length(-1, 1024).unwrap_err().code,
        "clipboardRead"
    );
    assert_eq!(
        check_transfer_length(1025, 1024).unwrap_err().code,
        "clipboardTooLarge"
    );
    assert_eq!(
        check_transfer_length(i32::MAX, MAX_CLIPBOARD_BYTES)
            .unwrap_err()
            .code,
        "clipboardTooLarge"
    );
}

#[test]
fn linux_oversize_marker_is_ordinary_text_and_cannot_reuse_legacy_rows() {
    let malformed = super::linux_data::marker_result(Err(ClipboardError::new(
        "clipboardTooLarge",
        "oversize test marker",
    )))
    .unwrap();
    let result = storage::read_snapshot(Snapshot {
        text: Some("a\nb".to_owned()),
        legacy: Some(b"2".to_vec()),
        block: Some(malformed),
    })
    .unwrap();
    assert_eq!(result, request("a\nb", None));
    assert_eq!(
        super::linux_data::marker_result(Err(ClipboardError::new(
            "clipboardRead",
            "test transport failure",
        )))
        .unwrap_err()
        .code,
        "clipboardRead"
    );
}

#[test]
fn linux_late_native_response_keeps_operation_reserved_after_caller_returns() {
    use super::linux_data::OperationLease;
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };
    let busy = Arc::new(AtomicBool::new(false));
    let first = OperationLease::acquire(busy.clone()).unwrap();
    let native_callback = first.clone();
    assert!(first.is_active());
    assert_eq!(
        OperationLease::acquire(busy.clone()).err().unwrap().code,
        "clipboardUnavailable"
    );
    drop(first);
    assert!(busy.load(Ordering::Acquire));
    assert!(OperationLease::acquire(busy.clone()).is_err());
    drop(native_callback);
    assert!(!busy.load(Ordering::Acquire));
    let next = OperationLease::acquire(busy.clone()).unwrap();
    drop(next);
    assert!(!busy.load(Ordering::Acquire));
}

#[test]
fn windows_zero_padded_markers_verify_as_the_same_values() {
    let text = "a\nb";
    let mut block = serde_json::to_vec(&metadata::block_metadata(text, 2)).unwrap();
    block.resize(block.len() + 16, 0);
    let backend = FakeBackend {
        value: RefCell::new(Snapshot {
            text: Some(text.to_owned()),
            legacy: Some(b"2\0\0\0\0\0\0\0".to_vec()),
            block: Some(block),
        }),
        preserve_markers: true,
        ..FakeBackend::default()
    };
    assert_eq!(
        storage::write(&backend, &request(text, Some(2))).unwrap(),
        request(text, Some(2))
    );
}
