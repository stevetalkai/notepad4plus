use super::*;
use std::io::Cursor;

fn request() -> WorkerRequest {
    WorkerRequest {
        run_id: "432153a9-43b7-4f62-8bf4-4b70f86d2f71".into(),
        text: "<root/>".into(),
        mode: EngineMode::Syntax,
        rule: None,
        base: None,
        directories: Vec::new(),
    }
}

fn messages(values: &[WorkerMessage]) -> Vec<u8> {
    let mut output = Vec::new();
    for value in values {
        let bytes =
            transport::encode(value, protocol::MAX_OUTPUT_BYTES, "too_many_errors").unwrap();
        transport::write_frame(&mut output, &bytes).unwrap();
    }
    output
}

#[test]
fn pre_cancel_and_input_checks_do_not_start_an_executable() {
    let nonexistent = Path::new("/not-an-xml-worker-executable");
    let mut ignore_spawn = |_| {};
    let cancelled = AtomicBool::new(true);
    assert_eq!(
        execute_at(nonexistent, request(), &cancelled, &mut ignore_spawn)
            .error_code
            .as_deref(),
        Some("cancelled")
    );
    let mut invalid = request();
    invalid.run_id = "invalid".into();
    let active = AtomicBool::new(false);
    assert_eq!(
        execute_at(nonexistent, invalid, &active, &mut ignore_spawn)
            .error_code
            .as_deref(),
        Some("worker_protocol")
    );
    let mut oversized = request();
    oversized.text = "a".repeat(protocol::MAX_INPUT_BYTES + 1);
    assert_eq!(
        execute_at(nonexistent, oversized, &active, &mut ignore_spawn)
            .error_code
            .as_deref(),
        Some("too_large")
    );
    assert_eq!(
        execute_at(nonexistent, request(), &active, &mut ignore_spawn)
            .error_code
            .as_deref(),
        Some("unavailable")
    );
}

#[test]
fn parent_accepts_an_invalid_document_result_with_matching_ready_and_completion() {
    let id = request().run_id;
    let expected = EngineResult::failure("read_failed");
    let bytes = messages(&[
        WorkerMessage::Ready { run_id: id.clone() },
        WorkerMessage::Completed {
            run_id: id.clone(),
            result: expected,
        },
    ]);
    let (events, received) = mpsc::channel();
    let result = read_response(Cursor::new(bytes), &id, &events).unwrap();
    assert_eq!(result.error_code.as_deref(), Some("read_failed"));
    assert!(matches!(received.try_recv(), Ok(Event::Ready)));
}

#[test]
fn mismatched_duplicate_ready_and_extra_output_are_protocol_failures() {
    let id = request().run_id;
    let wrong = uuid::Uuid::new_v4().to_string();
    let ready = || WorkerMessage::Ready { run_id: id.clone() };
    let done = |id: String| WorkerMessage::Completed {
        run_id: id,
        result: EngineResult::failure("read_failed"),
    };
    for values in [
        vec![
            WorkerMessage::Ready {
                run_id: wrong.clone(),
            },
            done(id.clone()),
        ],
        vec![ready(), done(wrong)],
        vec![ready(), ready()],
        vec![ready(), done(id.clone()), ready()],
    ] {
        let (events, _received) = mpsc::channel();
        assert_eq!(
            read_response(Cursor::new(messages(&values)), &id, &events).unwrap_err(),
            "worker_protocol"
        );
    }
}

#[test]
fn stderr_collection_is_bounded_and_does_not_store_child_output() {
    assert!(collect_stderr(Cursor::new(vec![b'x'; STDERR_BYTES])).is_ok());
    assert_eq!(
        collect_stderr(Cursor::new(vec![b'x'; STDERR_BYTES + 1])),
        Err("worker_protocol")
    );
}
