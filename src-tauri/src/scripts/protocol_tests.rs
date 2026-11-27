use serde_json::json;

use super::*;

fn request(source: &str, text: &str) -> ScriptRequest {
    ScriptRequest {
        source: source.into(),
        context: ScriptContext {
            text: text.into(),
            ..ScriptContext::default()
        },
        ..ScriptRequest::default()
    }
}

fn output(value: Value) -> Result<ScriptResult, ScriptError> {
    parse_output(value, "original", Vec::new())
}

fn diagnostic_result(entries: Value) -> ScriptResult {
    output(json!({"mode":"analyze", "summary":"report", "diagnostics":entries})).unwrap()
}

fn error_code<T: std::fmt::Debug>(result: Result<T, ScriptError>, code: &str) {
    assert_eq!(result.unwrap_err().code, code);
}

#[test]
fn context_serialization_has_only_actual_main_fields() {
    let value = serde_json::to_value(ScriptRequest::default()).unwrap();
    assert_eq!(value["defaultLocale"], "en");
    assert_eq!(value["context"]["cursor"], json!({"line":1,"column":1}));
    assert_eq!(value["context"]["fileName"], "CurrentFile.txt");
    assert_eq!(value["context"]["params"], json!({}));
    assert_eq!(
        value["context"]["api"]["replaceAllHint"],
        "ctx.text = ctx.text.split(from).join(to)"
    );
    for missing in ["language", "filePath", "encoding", "lineCount"] {
        assert!(value["context"].get(missing).is_none());
    }
}

#[test]
fn request_and_nested_context_reject_unknown_or_wrong_type_fields() {
    let clean =
        serde_json::to_value(request("function run(ctx) { return ctx.text; }", "x")).unwrap();
    for level in ["request", "context", "cursor"] {
        let mut value = clean.clone();
        let target = match level {
            "request" => &mut value,
            "context" => &mut value["context"],
            _ => &mut value["context"]["cursor"],
        };
        target
            .as_object_mut()
            .unwrap()
            .insert("permission".into(), json!(true));
        assert!(serde_json::from_value::<ScriptRequest>(value).is_err());
    }
    let mut value = clean;
    value["context"]["params"] = json!({"separator": 42});
    assert!(serde_json::from_value::<ScriptRequest>(value).is_err());
}

#[test]
fn prepare_preserves_frozen_locale_metadata_and_string_parameters() {
    let mut input = request(" function run(ctx) { return ctx.text; } ", "a\r\nb");
    input.default_locale = "de-DE-u-kn-true".into();
    input.context.selection = "a".into();
    input.context.cursor = ScriptCursor { line: 3, column: 4 };
    input.context.file_name = "汉字.txt".into();
    input.context.eol = "\r\n".into();
    input
        .context
        .params
        .insert("separator".into(), "\\t".into());
    let prepared = prepare_request(input.clone()).unwrap();
    assert_eq!(prepared.default_locale, input.default_locale);
    assert_eq!(prepared.context, input.context);
    assert_eq!(prepared.source, "function run(ctx) { return ctx.text; }");
}

#[test]
fn prepare_rejects_zero_cursor_invalid_or_overlong_locale() {
    for cursor in [(0, 1), (1, 0)] {
        let mut input = request("x", "");
        input.context.cursor = ScriptCursor {
            line: cursor.0,
            column: cursor.1,
        };
        error_code(prepare_request(input), "scriptInvalidContext");
    }
    for locale in [
        String::new(),
        "en_US".into(),
        "en-!".into(),
        "a".repeat(MAX_LOCALE_BYTES + 1),
    ] {
        let mut input = request("x", "");
        input.default_locale = locale;
        error_code(prepare_request(input), "scriptInvalidLocale");
    }
}

#[test]
fn sanitize_removes_all_fence_lines_and_uses_foundation_newline_scalars() {
    let source = "\u{200b}```js\r\nlet a=1;\u{0085}let b=2;\u{2028}let c=3;\u{2029}```\u{000b}let d=4;\u{000c}";
    assert_eq!(
        prepare_request(request(source, "")).unwrap().source,
        "let a=1;\nlet b=2;\nlet c=3;\nlet d=4;"
    );
    assert_eq!(sanitize_generated_source("a\r\nb"), "a\n\nb");
    assert_eq!(sanitize_generated_source("\u{feff}```js"), "\u{feff}```js");
}

#[test]
fn sanitize_preserves_the_six_main_bracket_replacements() {
    let correct = r"/\[[^\]\r\n]+\]/g";
    for bad in [
        r"/[[^]\r\n]+]/g",
        r"/[[^[]\r\n]*]/g",
        r"/[[^[]\r\n]+]/g",
        r"/[[^\r\n]+]/g",
    ] {
        assert_eq!(sanitize_generated_source(bad), correct);
    }
    assert_eq!(
        sanitize_generated_source(r"([[^]\r\n]+])"),
        r"(\[[^\]\r\n]+\])"
    );
    assert_eq!(
        sanitize_generated_source(r#"([[^"]\r\n]+])"#),
        r#"(\[[^"\]\r\n]+\])"#
    );
}

#[test]
fn foundation_trim_removes_nel_zws_but_keeps_bom() {
    assert_eq!(trim_foundation("\u{0085}\u{200b} a \u{200b}\u{0085}"), "a");
    assert_eq!(trim_foundation("\u{feff}a\u{feff}"), "\u{feff}a\u{feff}");
    error_code(
        prepare_request(request("\u{0085}\u{200b}", "")),
        "scriptEmpty",
    );
    assert_eq!(
        prepare_request(request("\u{feff}", "")).unwrap().source,
        "\u{feff}"
    );
}

#[test]
fn source_character_boundary_counts_graphemes_not_utf16_or_scalars() {
    let source = "a\u{301}".repeat(MAX_SOURCE_GRAPHEMES);
    let mut input = request(&source, "");
    assert!(prepare_request(input.clone()).is_ok());
    input.source.push('x');
    error_code(prepare_request(input), "scriptSourceTooLarge");
    assert!(!exceeds_graphemes("👩‍💻🇨🇳e\u{301}", 3));
    assert!(exceeds_graphemes("👩‍💻🇨🇳e\u{301}", 2));
    // Independently checked with this host's Swift String.count: one.
    assert!(!exceeds_graphemes("\r\n", 1));
}

#[test]
fn source_byte_limit_is_separate_from_character_limit() {
    let source = format!("a{}", "\u{301}".repeat(MAX_SOURCE_BYTES / 2));
    assert_eq!(source.graphemes(true).count(), 1);
    error_code(
        prepare_request(request(&source, "")),
        "scriptSourceBytesExceeded",
    );
}

#[test]
fn input_character_boundary_is_checked_independently() {
    let mut input = request("x", &"x".repeat(MAX_INPUT_GRAPHEMES));
    assert!(prepare_request(input.clone()).is_ok());
    input.context.text.push('x');
    error_code(prepare_request(input), "scriptInputTooLarge");
}

#[test]
fn overall_request_byte_limit_includes_api_and_other_metadata() {
    let mut input = request("x", "");
    input
        .context
        .api
        .insert("large".into(), "x".repeat(MAX_REQUEST_BYTES));
    error_code(prepare_request(input), "scriptRequestBytesExceeded");
}

#[test]
fn json_byte_counter_counts_escaping_and_inclusive_boundary() {
    let value = json!("\0".repeat(8));
    assert_eq!(serde_json::to_vec(&value).unwrap().len(), 50);
    assert!(check_json_bytes(&value, 50, "limit").is_ok());
    error_code(check_json_bytes(&value, 49, "limit"), "limit");
    assert!(check_json_bytes(&json!("é"), 4, "limit").is_ok());
}

#[test]
fn string_return_including_empty_is_successful_transform() {
    for text in ["", "new", "\r\n汉字"] {
        let result = output(json!(text)).unwrap();
        assert_eq!(result.status, ScriptStatus::Success);
        assert_eq!(result.mode, ScriptMode::Transform);
        assert!(result.should_apply_text);
        assert_eq!(result.text, text);
        assert!(result.summary.is_none());
    }
}

#[test]
fn invalid_root_values_do_not_become_stringified_text() {
    for value in [Value::Null, json!(false), json!(123), json!([])] {
        error_code(output(value), "scriptInvalidReturnValue");
    }
}

#[test]
fn legacy_text_has_priority_over_mode_status_and_nested_transform() {
    let result = output(json!({
        "text":"", "mode":"analyze", "status":"failure", "transform":{"text":"wrong"},
        "selection":"", "summary":{"title":" result ","detail":" detail "},
        "copyText":" ", "extra":{"permission":true}
    }))
    .unwrap();
    assert_eq!(result.text, "");
    assert_eq!(result.mode, ScriptMode::Transform);
    assert_eq!(result.status, ScriptStatus::Success);
    assert_eq!(result.selection.as_deref(), Some(""));
    assert_eq!(result.summary.unwrap().detail.as_deref(), Some("detail"));
    assert_eq!(result.copy_text.as_deref(), Some(" "));
}

#[test]
fn invalid_legacy_text_type_falls_through_to_new_command() {
    let result = output(json!({"text":42,"mode":"transform","transform":{"text":"new"}})).unwrap();
    assert_eq!(result.text, "new");
}

#[test]
fn unknown_missing_or_non_string_mode_and_status_keep_main_defaults() {
    for value in [
        Value::Null,
        json!(123),
        json!({}),
        json!("unknown"),
        json!(" transform "),
    ] {
        let result = output(
            json!({"mode":value,"status":value,"summary":"report", "transform":{"text":"ignored"}}),
        )
        .unwrap();
        assert_eq!(result.mode, ScriptMode::Analyze);
        assert_eq!(result.status, ScriptStatus::Success);
        assert_eq!(result.text, "original");
        assert!(!result.should_apply_text);
    }
    let result = output(json!({"summary":"report"})).unwrap();
    assert_eq!(result.mode, ScriptMode::Analyze);
    assert_eq!(result.status, ScriptStatus::Success);
}

#[test]
fn mode_status_case_is_normalized_without_trimming() {
    let result =
        output(json!({"mode":"TRANSFORM","status":"FAILURE","transform":{"text":"new"}})).unwrap();
    assert_eq!(result.mode, ScriptMode::Transform);
    assert_eq!(result.status, ScriptStatus::Failure);
    assert!(result.should_apply_text);
    let result =
        output(json!({"mode":"transform","status":" failure ","transform":{"text":"new"}}))
            .unwrap();
    assert_eq!(result.status, ScriptStatus::Success);
}

#[test]
fn analyze_ignores_transform_and_requires_report_beyond_logs() {
    let result =
        output(json!({"mode":"analyze", "summary":"report", "transform":{"text":"ignored"}}))
            .unwrap();
    assert_eq!(result.text, "original");
    error_code(
        parse_output(
            json!({"mode":"analyze"}),
            "original",
            vec!["[log] only".into()],
        ),
        "scriptInvalidCommand",
    );
    error_code(
        output(json!({"mode":"analyze","copyText":""})),
        "scriptInvalidCommand",
    );
    assert!(output(json!({"mode":"analyze","copyText":" "})).is_ok());
}

#[test]
fn transform_requires_string_text_but_accepts_empty() {
    for value in [json!({}), json!({"text":123}), Value::Null, json!([])] {
        error_code(
            output(json!({"mode":"transform","transform":value,"summary":"x"})),
            "scriptMissingTransformText",
        );
    }
    assert_eq!(
        output(json!({"mode":"transform","transform":{"text":""}}))
            .unwrap()
            .text,
        ""
    );
}

#[test]
fn hybrid_with_or_without_transform_and_failure_keeps_separate_state() {
    let changed =
        output(json!({"mode":"hybrid","status":"failure","transform":{"text":"new"}})).unwrap();
    assert_eq!(changed.status, ScriptStatus::Failure);
    assert!(changed.should_apply_text);
    let report = output(
        json!({"mode":"hybrid","status":"failure","summary":"report","transform":{"text":false}}),
    )
    .unwrap();
    assert!(!report.should_apply_text);
    assert_eq!(report.text, "original");
    error_code(
        output(json!({"mode":"hybrid","status":"failure"})),
        "scriptInvalidCommand",
    );
}

#[test]
fn summary_normalizes_foundation_whitespace_without_stringifying_bad_types() {
    let result =
        output(json!({"text":"new","summary":"\u{200b}\u{0085} report \u{200b}"})).unwrap();
    assert_eq!(
        result.summary.unwrap(),
        ScriptSummary {
            title: "report".into(),
            detail: None
        }
    );
    for summary in [
        json!(42),
        json!({"title":false}),
        json!({"title":" ","detail":"real"}),
        json!("\u{200b}"),
    ] {
        assert!(output(json!({"text":"new","summary":summary}))
            .unwrap()
            .summary
            .is_none());
    }
    let result =
        output(json!({"text":"new","summary":{"title":"\u{feff}","detail":" \u{0085}"}})).unwrap();
    assert_eq!(
        result.summary.unwrap(),
        ScriptSummary {
            title: "\u{feff}".into(),
            detail: None
        }
    );
}

#[test]
fn selection_priority_and_wrong_optional_types_match_main() {
    for nested in [json!("nested"), json!("")] {
        let result = output(json!({"mode":"transform","transform":{"text":"new","selection":nested},"selection":"top"})).unwrap();
        assert_eq!(result.selection.unwrap(), nested.as_str().unwrap());
    }
    let result = output(json!({"mode":"transform","transform":{"text":"new","selection":42},"selection":"top","copyText":false})).unwrap();
    assert_eq!(result.selection.as_deref(), Some("top"));
    assert!(result.copy_text.is_none());
}

#[test]
fn diagnostics_filter_invalid_entries_keep_order_ids_and_normalize_columns() {
    let result = diagnostic_result(json!([
        {"line":0,"message":"invalid"},
        {"line":1,"startColumn":-2,"endColumn":0,"message":" valid ","excerpt":" \u{0085}","id":"duplicate"},
        {"line":2,"message":"second","id":"duplicate","severity":"ERROR"},
        {"line":3,"message":"third","id":"","severity":" info "},
        {"line":4,"message":false}
    ]));
    assert_eq!(result.diagnostics.len(), 3);
    let first = &result.diagnostics[0];
    assert_eq!(
        (first.line, first.start_column, first.end_column),
        (1, 1, 1)
    );
    assert_eq!(first.message, "valid");
    assert!(first.excerpt.is_none());
    assert_eq!(first.severity, ScriptSeverity::Warning);
    assert_eq!(result.diagnostics[1].id, "duplicate");
    assert_eq!(result.diagnostics[1].severity, ScriptSeverity::Error);
    assert_eq!(result.diagnostics[2].id, "");
    assert_eq!(result.diagnostics[2].severity, ScriptSeverity::Warning);
}

#[test]
fn diagnostic_numeric_conversion_is_strict_and_finite_fraction_truncates() {
    let result = diagnostic_result(json!([
        {"line":"2","startColumn":"3","message":"string"},
        {"line":"2abc","message":"bad integer"},
        {"line":1.9,"startColumn":2.9,"endColumn":1.5,"message":"fraction"},
        {"line":true,"startColumn":false,"message":"boolean"},
        {"line":"9223372036854775808","message":"overflowed string"}
    ]));
    assert_eq!(result.diagnostics.len(), 3);
    assert_eq!(result.diagnostics[0].id, "2:3-4:0");
    assert_eq!(
        (
            result.diagnostics[1].line,
            result.diagnostics[1].start_column,
            result.diagnostics[1].end_column
        ),
        (1, 2, 2)
    );
    assert_eq!(result.diagnostics[2].line, 1);
}

#[test]
fn unsafe_json_position_numbers_and_default_column_overflow_are_rejected() {
    for value in [
        json!(MAX_SAFE_INTEGER + 1),
        json!(u64::MAX),
        json!(1e100),
        json!(-1e100),
        json!((MAX_SAFE_INTEGER + 1).to_string()),
    ] {
        error_code(
            output(json!({"mode":"analyze","diagnostics":[{"line":value,"message":"unsafe"}]})),
            "scriptUnsafeNumber",
        );
    }
    error_code(
        output(
            json!({"mode":"analyze","diagnostics":[{"line":1,"startColumn":MAX_SAFE_INTEGER,"message":"overflow"}]}),
        ),
        "scriptUnsafeNumber",
    );
    assert!(output(json!({"mode":"analyze","diagnostics":[{"line":1,"startColumn":MAX_SAFE_INTEGER,"endColumn":MAX_SAFE_INTEGER,"message":"safe"}]})).is_ok());
}

#[test]
fn mixed_diagnostic_array_even_after_limit_invalidates_whole_array() {
    for entry in [Value::Null, json!("wrong"), json!([])] {
        assert!(
            diagnostic_result(json!([{"line":1,"message":"valid"},entry]))
                .diagnostics
                .is_empty()
        );
    }
    let mut entries = vec![json!({"line":1,"message":"valid"}); MAX_DIAGNOSTICS];
    entries.push(Value::Null);
    assert!(diagnostic_result(Value::Array(entries))
        .diagnostics
        .is_empty());
}

#[test]
fn diagnostic_prefix_is_taken_before_filtering_and_id_uses_original_index() {
    let mut entries = vec![json!({"line":0,"message":"invalid"}); MAX_DIAGNOSTICS];
    entries.push(json!({"line":1,"message":"after cutoff"}));
    assert!(diagnostic_result(Value::Array(entries.clone()))
        .diagnostics
        .is_empty());
    entries[MAX_DIAGNOSTICS - 1] = json!({"line":1,"message":"last retained"});
    entries.push(json!({"line":MAX_SAFE_INTEGER+1,"message":"ignored unsafe value"}));
    let result = diagnostic_result(Value::Array(entries));
    assert_eq!(result.diagnostics.len(), 1);
    assert_eq!(result.diagnostics[0].id, "1:1-2:1999");
}

#[test]
fn raw_log_fields_are_ignored_and_captured_logs_keep_only_first_200() {
    let mut logs = (0..MAX_LOGS)
        .map(|i| format!("[log] {i}"))
        .collect::<Vec<_>>();
    logs.push("x".repeat(MAX_LOG_BYTES + 1));
    let result = parse_output(
        json!({"text":"new","logs":["forged"],"consoleLogs":["forged"]}),
        "input",
        logs,
    )
    .unwrap();
    assert_eq!(result.logs.len(), MAX_LOGS);
    assert_eq!(result.logs[0], "[log] 0");
    assert_eq!(result.logs.last().unwrap(), "[log] 199");
}

#[test]
fn log_byte_limits_accept_exact_boundaries_and_reject_one_byte_more() {
    let logs = vec!["x".repeat(MAX_LOG_BYTES); MAX_TOTAL_LOG_BYTES / MAX_LOG_BYTES];
    assert!(parse_output(json!("new"), "", logs.clone()).is_ok());
    let mut too_many_bytes = logs;
    too_many_bytes.push("x".into());
    error_code(
        parse_output(json!("new"), "", too_many_bytes),
        "scriptLogBytesExceeded",
    );
    error_code(
        parse_output(json!("new"), "", vec!["x".repeat(MAX_LOG_BYTES + 1)]),
        "scriptLogBytesExceeded",
    );
}

#[test]
fn output_and_copy_character_limits_are_independent_and_inclusive() {
    let mut result = output(json!("x".repeat(MAX_OUTPUT_GRAPHEMES))).unwrap();
    result.text.push('x');
    error_code(validate_result(&result), "scriptOutputTooLarge");
    result.text.clear();
    result.mode = ScriptMode::Analyze;
    result.should_apply_text = false;
    result.copy_text = Some("x".repeat(MAX_OUTPUT_GRAPHEMES));
    assert!(validate_result(&result).is_ok());
    result.copy_text.as_mut().unwrap().push('x');
    error_code(validate_result(&result), "scriptOutputTooLarge");
}

#[test]
fn raw_return_byte_limit_includes_ignored_fields() {
    error_code(
        output(json!({"text":"new","ignored":"x".repeat(MAX_RESULT_BYTES)})),
        "scriptResultBytesExceeded",
    );
}

#[test]
fn normalized_result_is_camel_case_and_rejects_unknown_nested_fields() {
    let result = output(json!({"mode":"transform","transform":{"text":"new"},"summary":"report","diagnostics":[{"line":1,"message":"check"}]})).unwrap();
    let value = serde_json::to_value(&result).unwrap();
    assert_eq!(value["shouldApplyText"], true);
    assert!(value.get("copyText").is_some());
    assert_eq!(value["diagnostics"][0]["startColumn"], 1);
    assert_eq!(
        serde_json::from_value::<ScriptResult>(value.clone()).unwrap(),
        result
    );
    for level in ["result", "summary", "diagnostic"] {
        let mut value = value.clone();
        let target = match level {
            "result" => &mut value,
            "summary" => &mut value["summary"],
            _ => &mut value["diagnostics"][0],
        };
        target
            .as_object_mut()
            .unwrap()
            .insert("isPro".into(), json!(true));
        assert!(serde_json::from_value::<ScriptResult>(value).is_err());
    }
}

#[test]
fn parent_validation_rejects_forged_mode_apply_report_and_position_invariants() {
    let clean = output(json!("new")).unwrap();
    let mut result = clean.clone();
    result.mode = ScriptMode::Analyze;
    error_code(validate_result(&result), "scriptInvalidResult");
    result = clean.clone();
    result.should_apply_text = false;
    error_code(validate_result(&result), "scriptInvalidResult");
    result = clean.clone();
    result.mode = ScriptMode::Hybrid;
    result.should_apply_text = false;
    result.logs.push("[log] no real report".into());
    error_code(validate_result(&result), "scriptInvalidCommand");
    result = diagnostic_result(json!([{"line":1,"message":"valid"}]));
    result.diagnostics[0].line = MAX_SAFE_INTEGER + 1;
    error_code(validate_result(&result), "scriptUnsafeNumber");
}

#[test]
fn parent_validation_rejects_noncanonical_summary_diagnostic_and_excess_counts() {
    let clean = output(
        json!({"text":"new","summary":"report","diagnostics":[{"line":1,"message":"valid"}]}),
    )
    .unwrap();
    let mut result = clean.clone();
    result.summary.as_mut().unwrap().detail = Some(" ".into());
    error_code(validate_result(&result), "scriptInvalidResult");
    result = clean.clone();
    result.diagnostics[0].message = " padded ".into();
    error_code(validate_result(&result), "scriptInvalidResult");
    result = clean.clone();
    result.diagnostics = vec![result.diagnostics[0].clone(); MAX_DIAGNOSTICS + 1];
    error_code(validate_result(&result), "scriptInvalidResult");
    result = clean;
    result.logs = vec!["x".into(); MAX_LOGS + 1];
    error_code(validate_result(&result), "scriptInvalidResult");
}

#[test]
fn prepare_always_invokes_source_capability_and_raw_loop_checks() {
    error_code(
        prepare_request(request(
            "function run(ctx) { fetch('x'); return ctx.text; }",
            "",
        )),
        "scriptRestrictedCapability",
    );
    error_code(
        prepare_request(request("function run(ctx) { return 'while (text)'; }", "")),
        "scriptUnsupportedSyntax",
    );
    assert!(prepare_request(request("function run(ctx) { return 'fetch(x)'; }", "")).is_ok());
}
