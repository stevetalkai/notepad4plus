use super::{filename, format, localization};
use crate::scripts::library::{PluginCategory, PluginKind, StoredPlugin};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    time::{Duration, SystemTime},
};

pub(super) fn fixture(source: &str) -> Vec<u8> {
    serde_json::to_vec(&json!({
        "schemaVersion":1, "kind":"script", "exportedAt":"2026-10-04T00:00:00Z",
        "script":{"name":"示例脚本", "summary":"源分支导出格式", "source":source, "categoryRawValue":"lineOps"},
    })).unwrap()
}

pub(super) fn user(source: &str) -> StoredPlugin {
    StoredPlugin {
        id: "user.script.test".into(),
        name: "Name / 示例".into(),
        summary: "Summary\r\n".into(),
        source: source.into(),
        is_enabled: true,
        kind: PluginKind::User,
        category: PluginCategory::LineOps,
        updated_at: 812_345_678.0,
        is_pinned: false,
        pinned_at: None,
        shortcut_slot: None,
        extra: BTreeMap::new(),
    }
}

fn change(value: Value) -> Result<super::ScriptPackageCandidate, crate::files::FileError> {
    format::decode(
        &serde_json::to_vec(&value).unwrap(),
        "fixture.nppscript".into(),
    )
}

#[test]
fn main_wire_fixture_preserves_all_script_fields_and_has_no_execution_length_limit() {
    let source = "// café 👩‍👩‍👧‍👦\r\nfunction run(ctx) { return ctx.text; }\r\n".repeat(1000);
    assert!(source.len() > 24_000);
    let candidate = format::decode(&fixture(&source), "来自主版.nppscript".into()).unwrap();
    assert_eq!(candidate.file_name, "来自主版.nppscript");
    assert_eq!(candidate.name, "示例脚本");
    assert_eq!(candidate.summary, "源分支导出格式");
    assert_eq!(candidate.source, source);
    assert_eq!(candidate.category_raw_value, "lineOps");
    assert_eq!(candidate.schema_version, 1);
    assert_eq!(candidate.exported_at, "2026-10-04T00:00:00Z");
}

#[test]
fn integer_schema_versions_are_not_restricted_to_one() {
    for version in [i64::MIN, -1, 0, 1, 2, i64::MAX] {
        let mut package: Value = serde_json::from_slice(&fixture("source")).unwrap();
        package["schemaVersion"] = json!(version);
        assert_eq!(change(package).unwrap().schema_version, version);
    }
    for version in [json!(1.0), json!(2e0)] {
        let mut package: Value = serde_json::from_slice(&fixture("source")).unwrap();
        package["schemaVersion"] = version;
        assert!(change(package).is_ok());
    }
}

#[test]
fn bad_schema_fields_and_json_are_rejected() {
    for version in [
        json!(1.5),
        json!(true),
        json!(null),
        json!("1"),
        json!({}),
        json!(u64::MAX),
    ] {
        let mut package: Value = serde_json::from_slice(&fixture("source")).unwrap();
        package["schemaVersion"] = version;
        assert_eq!(change(package).unwrap_err().code, "scriptPackageInvalid");
    }
    for bytes in [
        b"not JSON".as_slice(),
        b"[]",
        b"null",
        b"{\"schemaVersion\":NaN}",
        b"{\"kind\":\"script\"}",
    ] {
        assert_eq!(
            format::decode(bytes, "bad.nppscript".into())
                .unwrap_err()
                .code,
            "scriptPackageInvalid"
        );
    }
}

#[test]
fn host_main_oracle_date_spellings_are_preserved_without_fraction_or_offset_rewriting() {
    for date in [
        "2026-10-04T12:34:56Z",
        "2026-10-04T12:34:56+08:00",
        "2026-10-04T12:34:56.123Z",
        "2026-10-04T12:34:56z",
        "2026-10-04T12:34:56+0800",
    ] {
        let mut package: Value = serde_json::from_slice(&fixture("source")).unwrap();
        package["exportedAt"] = json!(date);
        assert_eq!(change(package).unwrap().exported_at, date);
    }
}

#[test]
fn bad_dates_and_platform_nonexistent_calendar_day_check_are_rejected() {
    for date in [
        "",
        "today",
        "2026-10-04",
        "2026-10-04T12:34:56",
        "2026-13-04T12:34:56Z",
        "2026-02-30T12:34:56Z",
        "2026-10-04T12:34:56+29:00",
    ] {
        let mut package: Value = serde_json::from_slice(&fixture("source")).unwrap();
        package["exportedAt"] = json!(date);
        assert_eq!(change(package).unwrap_err().code, "scriptPackageInvalid");
    }
}

#[test]
fn pipeline_is_always_unsupported_even_when_its_payload_is_bad() {
    for package in [
        json!({"kind":"pipeline"}),
        json!({"kind":"pipeline","schemaVersion":"bad","exportedAt":false,"script":7}),
    ] {
        assert_eq!(
            change(package).unwrap_err().code,
            "scriptPackageUnsupported"
        );
    }
    let mut missing: Value = serde_json::from_slice(&fixture("source")).unwrap();
    missing.as_object_mut().unwrap().remove("script");
    assert_eq!(
        change(missing).unwrap_err().code,
        "scriptPackageUnsupported"
    );
    let mut null: Value = serde_json::from_slice(&fixture("source")).unwrap();
    null["script"] = Value::Null;
    assert_eq!(change(null).unwrap_err().code, "scriptPackageUnsupported");
}

#[test]
fn malformed_payload_fields_fail_but_unknown_category_and_unknown_fields_survive() {
    for field in ["name", "summary", "source", "categoryRawValue"] {
        let mut package: Value = serde_json::from_slice(&fixture("source")).unwrap();
        package["script"].as_object_mut().unwrap().remove(field);
        assert_eq!(change(package).unwrap_err().code, "scriptPackageInvalid");
        let mut package: Value = serde_json::from_slice(&fixture("source")).unwrap();
        package["script"][field] = json!(7);
        assert_eq!(change(package).unwrap_err().code, "scriptPackageInvalid");
    }
    let mut package: Value = serde_json::from_slice(&fixture("\0source\r\n")).unwrap();
    package["script"]["categoryRawValue"] = json!("futureCategory");
    package["script"]["extra"] = json!([1, 2, 3]);
    package["extra"] = json!({"unused":true});
    let candidate = change(package).unwrap();
    assert_eq!(candidate.source, "\0source\r\n");
    assert_eq!(candidate.category_raw_value, "futureCategory");
}

#[test]
fn host_main_bom_encodings_preserve_the_same_source() {
    let original = fixture("é 👩‍👩‍👧‍👦\r\n");
    let text = std::str::from_utf8(&original).unwrap();
    let mut encoded = vec![vec![0xef, 0xbb, 0xbf]];
    encoded[0].extend_from_slice(&original);
    for (bom, little) in [(vec![0xff, 0xfe], true), (vec![0xfe, 0xff], false)] {
        let mut bytes = bom;
        for unit in text.encode_utf16() {
            bytes.extend_from_slice(&if little {
                unit.to_le_bytes()
            } else {
                unit.to_be_bytes()
            });
        }
        encoded.push(bytes);
    }
    let mut utf32 = vec![0, 0, 0xfe, 0xff];
    for scalar in text.chars() {
        utf32.extend_from_slice(&(scalar as u32).to_be_bytes());
    }
    encoded.push(utf32);
    for bytes in encoded {
        assert_eq!(
            format::decode(&bytes, "encoded.nppscript".into())
                .unwrap()
                .source,
            "é 👩‍👩‍👧‍👦\r\n"
        );
    }
}

#[test]
fn utf32_little_endian_bom_is_explicit_additional_platform_support() {
    let original = fixture("source 😀");
    let mut bytes = vec![0xff, 0xfe, 0, 0];
    for scalar in std::str::from_utf8(&original).unwrap().chars() {
        bytes.extend_from_slice(&(scalar as u32).to_le_bytes());
    }
    assert_eq!(
        format::decode(&bytes, "utf32le.nppscript".into())
            .unwrap()
            .source,
        "source 😀"
    );
}

#[test]
fn malformed_unicode_encoding_and_surrogates_are_rejected() {
    for bytes in [
        b"\xef\xbb\xbf\xff".as_slice(),
        b"\xff\xfe\x00",
        b"\xfe\xff\xd8\x00",
        b"\x00\x00\xfe\xff\x00\x00\xd8\x00",
        b"\x00\x00\xfe\xff\x00",
    ] {
        assert_eq!(
            format::decode(bytes, "encoding.nppscript".into())
                .unwrap_err()
                .code,
            "scriptPackageInvalid"
        );
    }
}

#[test]
fn exported_wire_is_schema_one_whole_seconds_utc_and_roundtrips_exact_source() {
    let plugin = user("// 原字串\r\nfunction run(ctx) { return ctx.text; }\r\n");
    let bytes = format::encode(
        &plugin,
        SystemTime::UNIX_EPOCH + Duration::from_millis(1234),
    )
    .unwrap();
    let value: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(value["schemaVersion"], 1);
    assert_eq!(value["kind"], "script");
    assert_eq!(value["exportedAt"], "1970-01-01T00:00:01Z");
    assert!(value.get("pipeline").is_none());
    let candidate = format::decode(&bytes, "roundtrip.nppscript".into()).unwrap();
    assert_eq!(candidate.name, plugin.name);
    assert_eq!(candidate.summary, plugin.summary);
    assert_eq!(candidate.source, plugin.source);
    assert_eq!(candidate.category_raw_value, "lineOps");
}

#[test]
fn main_suggested_filename_rules_keep_source_behavior_before_platform_additions() {
    for (name, expected) in [
        ("  foo bar  ", "foo-bar.nppscript"),
        ("/:\\?%*|\"<>", "script.nppscript"),
        (".- 示例 -.", "示例.nppscript"),
        ("a/b:c\\d?e%f*g|h\"i<j>k", "a-b-c-d-e-f-g-h-i-j-k.nppscript"),
        ("\u{85}\u{200b}foo\u{200b}", "foo.nppscript"),
        ("\u{feff}foo", "\u{feff}foo.nppscript"),
        (" ", "script.nppscript"),
    ] {
        assert_eq!(filename::suggested_name(name), expected);
    }
}

#[test]
fn windows_reserved_names_control_characters_and_length_are_explicit_additions() {
    for name in [
        "CON", "con.txt", "NUL", "PRN", "AUX", "COM1", "LPT9", "COM¹", "CONIN$",
    ] {
        assert!(filename::suggested_name(name).starts_with("script-"));
    }
    assert_eq!(
        filename::suggested_name("a\0b\n\u{7f}c"),
        "a-b--c.nppscript"
    );
    assert_eq!(filename::suggested_name("COM10"), "COM10.nppscript");
    let long = filename::suggested_name(&"👩‍👩‍👧‍👦".repeat(100));
    assert!(long.len() <= 250 && long.encode_utf16().count() <= 250);
    let base = long.strip_suffix(".nppscript").unwrap();
    assert!(base.is_empty() || "👩‍👩‍👧‍👦".repeat(100).starts_with(base));
}

#[test]
fn native_dialog_titles_and_filters_use_all_application_locales_and_unknown_falls_back_to_english()
{
    for locale in [
        "en", "zh-Hans", "ja", "ko", "de", "fr", "es", "it", "pt-BR", "ru", "sv",
    ] {
        for title in ["app.import_script", "app.export_file"] {
            let labels = localization::labels(locale, title).unwrap();
            assert!(!labels.0.is_empty() && !labels.1.is_empty());
        }
    }
    assert_eq!(
        localization::labels("unknown", "app.import_script").unwrap(),
        localization::labels("en", "app.import_script").unwrap()
    );
}

#[test]
fn invalid_kind_is_not_lowercased_or_trimmed() {
    for kind in ["Script", "script ", "unknown"] {
        let mut package: Value = serde_json::from_slice(&fixture("source")).unwrap();
        package["kind"] = json!(kind);
        assert_eq!(change(package).unwrap_err().code, "scriptPackageInvalid");
    }
}
