use super::*;
use std::io::Cursor;

fn response(ready_id: &str, completed_id: &str, trailing: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::new();
    let ready = transport::WorkerMessage::Ready {
        run_id: ready_id.into(),
    };
    transport::write_frame(
        &mut bytes,
        &transport::encode(&ready, transport::INIT_BYTES).unwrap(),
    )
    .unwrap();
    let result = parse_output(serde_json::json!("generated"), "original", Vec::new());
    let completed = transport::WorkerMessage::Completed {
        run_id: completed_id.into(),
        result,
    };
    transport::write_frame(&mut bytes, &transport::response_bytes(&completed).unwrap()).unwrap();
    bytes.extend_from_slice(trailing);
    bytes
}

#[test]
fn rejects_wrong_run_id_at_each_stage_and_trailing_output() {
    for bytes in [
        response("wrong", "wanted", &[]),
        response("wanted", "wrong", &[]),
        response("wanted", "wanted", &[1]),
    ] {
        let (events, _receiver) = mpsc::channel();
        assert!(read_response(Cursor::new(bytes), "wanted", &events).is_err());
    }
}

#[test]
fn accepts_complete_bounded_response_only_after_eof() {
    let (events, receiver) = mpsc::channel();
    let result = read_response(Cursor::new(response("id", "id", &[])), "id", &events)
        .unwrap()
        .unwrap();
    assert_eq!(result.text, "generated");
    assert!(matches!(receiver.try_recv(), Ok(Event::Ready)));
}

#[test]
fn stderr_limit_is_checked_while_reading() {
    collect_stderr(Cursor::new(vec![b'x'; STDERR_BYTES])).unwrap();
    assert_eq!(
        collect_stderr(Cursor::new(vec![b'x'; STDERR_BYTES + 1]))
            .unwrap_err()
            .code,
        "scriptStderrBytesExceeded"
    );
}
