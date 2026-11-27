use super::*;
use crate::xml_validation::transport;
use std::io::Cursor;

fn request() -> WorkerRequest {
    WorkerRequest {
        run_id: "432153a9-43b7-4f62-8bf4-4b70f86d2f71".into(),
        text: "<root>中文🙂</root>".into(),
        mode: EngineMode::Syntax,
        rule: None,
        base: None,
        directories: Vec::new(),
    }
}

#[test]
fn private_request_preserves_utf8_and_exact_mode_words() {
    for (mode, word) in [
        (EngineMode::Syntax, "syntax"),
        (EngineMode::DeclaredDTD, "declaredDTD"),
        (EngineMode::Xsd, "xsd"),
        (EngineMode::Dtd, "dtd"),
    ] {
        let mut request = request();
        request.mode = mode;
        let value = serde_json::to_value(&request).unwrap();
        assert_eq!(value["mode"], word);
        assert!(value.get("run_id").is_none());
        let decoded: WorkerRequest = serde_json::from_value(value).unwrap();
        assert_eq!(decoded.text, request.text);
        assert_eq!(decoded.mode, mode);
        assert!(validate_request(&decoded).is_ok());
    }
}

#[test]
fn request_rejects_unknown_fields_modes_and_invalid_run_identifier() {
    let mut value = serde_json::to_value(request()).unwrap();
    value["path"] = serde_json::json!("/ungranted");
    assert!(serde_json::from_value::<WorkerRequest>(value).is_err());
    let mut value = serde_json::to_value(request()).unwrap();
    value["mode"] = serde_json::json!("declaredDtd");
    assert!(serde_json::from_value::<WorkerRequest>(value).is_err());
    let mut request = request();
    request.run_id = "../../document.xml".into();
    assert_eq!(validate_request(&request), Err("worker_protocol"));
}

#[test]
fn document_limit_counts_utf8_bytes_and_accepts_exact_boundary() {
    let mut request = request();
    request.text = "🙂".repeat(MAX_INPUT_BYTES / 4);
    assert_eq!(request.text.len(), MAX_INPUT_BYTES);
    assert!(validate_request(&request).is_ok());
    request.text.push('a');
    assert_eq!(validate_request(&request), Err("too_large"));
}

#[test]
fn framing_rejects_large_length_before_read_and_missing_or_extra_bytes() {
    let mut oversized = Cursor::new(1000u32.to_be_bytes());
    assert_eq!(
        transport::read_frame::<serde_json::Value>(&mut oversized, 64, "too_many_errors")
            .unwrap_err(),
        "too_many_errors"
    );
    assert_eq!(oversized.position(), 4);
    let mut truncated = Cursor::new(vec![0, 0, 0, 2, b'{']);
    assert_eq!(
        transport::read_frame::<serde_json::Value>(&mut truncated, 64, "too_many_errors")
            .unwrap_err(),
        "worker_protocol"
    );
    assert_eq!(
        transport::require_eof(Cursor::new([0])),
        Err("worker_protocol")
    );
    assert!(transport::require_eof(Cursor::new([])).is_ok());
}

#[test]
fn limited_serialization_accounts_for_json_escapes_without_truncating() {
    let value = "\0\0";
    let bytes = transport::encode(&value, 14, "too_large").unwrap();
    assert_eq!(bytes.len(), 14);
    assert_eq!(transport::encode(&value, 13, "too_large"), Err("too_large"));
    let mut framed = Vec::new();
    transport::write_frame(&mut framed, &bytes).unwrap();
    let decoded: String = transport::read_frame(Cursor::new(framed), 14, "too_large").unwrap();
    assert_eq!(decoded, value);
}

#[test]
fn result_limits_do_not_turn_ordinary_validation_errors_into_execution_failures() {
    let issue = super::super::engine::EngineIssue {
        line: 2,
        column: 3,
        message: "Opening and ending tag mismatch".into(),
        file: "urn:notepad:xml:document".into(),
        is_document: true,
    };
    let mut result = EngineResult::failure("unused");
    result.error_code = None;
    result.issues = vec![issue.clone(); 100];
    assert!(!result.valid);
    assert!(validate_result(&result).is_ok());
    result.issues.push(issue);
    assert_eq!(validate_result(&result), Err("too_many_errors"));
    result.issues.clear();
    result
        .unreadable_resources
        .push(super::super::engine::ResourceFailure {
            url: "x".repeat(MAX_OUTPUT_BYTES),
            code: "unauthorized".into(),
        });
    assert_eq!(
        transport::encode(
            &WorkerMessage::Completed {
                run_id: request().run_id,
                result
            },
            MAX_OUTPUT_BYTES,
            "too_many_errors"
        ),
        Err("too_many_errors")
    );
}
