use super::*;

fn code(source: &str) -> Option<String> {
    validate_source(source).err().map(|error| error.code)
}

#[test]
fn all_thirteen_capability_patterns_are_checked_case_insensitively() {
    for source in [
        "FETCH ('x')",
        "XMLHTTPREQUEST",
        "websocket",
        "EVENTSOURCE",
        "IMPORT ('x')",
        "IMPORTSCRIPTS ('x')",
        "REQUIRE ('x')",
        "FILEMANAGER",
        "URLSESSION",
        "PROCESS ()",
        "NSTASK",
        "/BIN/",
        "SHELL",
    ] {
        assert_eq!(
            code(source).as_deref(),
            Some("scriptRestrictedCapability"),
            "{source}"
        );
    }
}

#[test]
fn word_boundaries_and_call_requirements_do_not_block_identifier_substrings() {
    for source in [
        "prefetch(x)",
        "fetchValue(x)",
        "const Process = 1;",
        "myFileManager",
        "shellScript",
        "XMLHttpRequestSuffix",
        "imports(x)",
        "requirement(x)",
    ] {
        assert!(validate_source(source).is_ok(), "{source}");
    }
}

#[test]
fn capability_order_matches_main_before_loop_errors() {
    let error = validate_source("shell; fetch(x); while (x) {}").unwrap_err();
    assert_eq!(error.code, "scriptRestrictedCapability");
    assert!(error.message.contains("fetch"));
}

#[test]
fn comments_and_quoted_or_template_text_mask_capability_names() {
    let source = r#"
// fetch(x) XMLHttpRequest
/* require(x) FileManager /bin/bash */
const a = "shell and URLSession";
const b = 'NSTask Process()';
const c = `WebSocket ${1 + 2} and EventSource`;
const shellScript = "fetch('/bin/bash')";
"#;
    assert!(validate_source(source).is_ok());
    let stripped = stripped_source(source);
    assert!(!stripped.contains("fetch"));
    assert!(stripped.contains("1 + 2"));
    assert!(stripped.contains("shellScript"));
}

#[test]
fn escaped_quotes_backticks_and_dollar_braces_remain_masked() {
    for source in [
        r#"const s = 'can\'t fetch(x)';"#,
        r#"const s = "escaped \" fetch(x)";"#,
        r#"const s = `escaped \` fetch(x)`;"#,
        r#"const s = `\${fetch(x)}`;"#,
    ] {
        assert!(validate_source(source).is_ok(), "{source}");
    }
}

#[test]
fn template_expressions_and_nested_braces_are_scanned_as_code() {
    for source in [
        r#"const s = `${fetch(x)}`;"#,
        r#"const s = `a ${({ a: { b: fetch(x) } }).a} tail`;"#,
        r#"const s = `${"ignored fetch(x)" + require(x)}`;"#,
        r#"const s = `${ /* ignored fetch(x) */ URLSession}`;"#,
        r#"const s = `${ 1 // ignored fetch(x)
            + Process() }`;"#,
    ] {
        assert_eq!(
            code(source).as_deref(),
            Some("scriptRestrictedCapability"),
            "{source}"
        );
    }
}

#[test]
fn template_depth_returns_to_literal_after_expression_closes() {
    let source = r#"const s = `before ${({a: {b: 2}}).a} shell fetch(x)`;"#;
    assert!(validate_source(source).is_ok());
    let stripped = stripped_source(source);
    assert!(stripped.contains("a: {b: 2"));
    assert!(!stripped.contains("fetch"));
    assert_eq!(
        code("`text` fetch(x)").as_deref(),
        Some("scriptRestrictedCapability")
    );
}

#[test]
fn placeholder_preserves_lf_and_prevents_joining_identifier_parts() {
    assert_eq!(stripped_source("a/*x\ny*/b"), "a   \n   b");
    assert_eq!(stripped_source("// x\nfetch(x)"), "    \nfetch(x)");
    assert!(validate_source("fet/* comment */ch(x)").is_ok());
}

#[test]
fn original_character_scanning_keeps_combined_delimiters_and_crlf_distinct() {
    let combined_quote = "'\u{301} fetch(x)";
    assert_eq!(stripped_source(combined_quote), combined_quote);
    assert_eq!(
        code(combined_quote).as_deref(),
        Some("scriptRestrictedCapability")
    );
    // Swift Character treats CRLF as one character, not the LF delimiter.
    assert!(!stripped_source("// x\r\nfetch(x)").contains("fetch"));
    assert!(stripped_source("// x\nfetch(x)").contains("fetch"));
}

#[test]
fn loops_use_unmasked_source_including_comments_and_string_false_positives() {
    for source in [
        "for (x) {}",
        "WHILE (x) {}",
        "Do { x }",
        "// for (example)",
        r#"const message = "while (example)";"#,
        r#"const message = `do { example }`;"#,
        "/* FOR \n (example) */",
    ] {
        assert_eq!(
            code(source).as_deref(),
            Some("scriptUnsupportedSyntax"),
            "{source}"
        );
    }
}

#[test]
fn callbacks_and_loop_identifier_substrings_remain_allowed() {
    for source in [
        "items.forEach(x => x)",
        "items.map(x => x)",
        "before(x)",
        "somewhile(x)",
        "todo { x }",
        "doWork()",
        "const before = 'safe';",
    ] {
        assert!(validate_source(source).is_ok(), "{source}");
    }
}

#[test]
fn scanner_does_not_claim_to_parse_regular_expression_literals() {
    // Main's scanner has no regex-literal mode: preserve this static check.
    assert_eq!(
        code("const re = /WebSocket/;").as_deref(),
        Some("scriptRestrictedCapability")
    );
    assert!(validate_source(r#"const re = /https?:\/\/[^\s]+/g;"#).is_ok());
}
