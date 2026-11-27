use super::*;
use std::io::Cursor;

#[test]
fn rejects_length_before_reading_payload() {
    let mut input = Cursor::new(1_000_000_u32.to_be_bytes());
    let result = read_frame::<serde_json::Value>(&mut input, 32);
    assert_eq!(result.unwrap_err().code, "scriptMessageBytesExceeded");
    assert_eq!(input.position(), 4);
}

#[test]
fn incomplete_or_unknown_ready_fields_are_rejected() {
    for raw in [
        b"{}".as_slice(),
        br#"{"kind":"ready","run_id":"id","extra":1}"#,
    ] {
        let mut bytes = Vec::new();
        write_frame(&mut bytes, raw).unwrap();
        assert!(read_frame::<WorkerMessage>(Cursor::new(bytes), INIT_BYTES).is_err());
    }
    assert!(read_frame::<serde_json::Value>(Cursor::new([0, 0, 0, 4, b'{']), 4).is_err());
}

#[test]
fn framed_roundtrip_and_trailing_byte_check() {
    let value = Initialize {
        run_id: "id".into(),
        default_locale: "zh-CN".into(),
    };
    let mut bytes = Vec::new();
    write_frame(&mut bytes, &encode(&value, INIT_BYTES).unwrap()).unwrap();
    let mut reader = Cursor::new(bytes);
    let decoded: Initialize = read_frame(&mut reader, INIT_BYTES).unwrap();
    assert_eq!(decoded.default_locale, "zh-CN");
    require_eof(reader).unwrap();
    assert!(require_eof(Cursor::new([1])).is_err());
}

#[test]
fn serialization_counts_escaped_bytes_and_stops_before_limit() {
    assert!(encode(&"\u{0000}".repeat(12), 32).is_err());
    assert_eq!(encode(&"hello", 7).unwrap(), b"\"hello\"");
    assert!(encode(&"hello", 6).is_err());
}
