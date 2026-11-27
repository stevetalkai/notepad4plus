use std::{collections::BTreeMap, io};

use icu_locale_core::Locale;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use unicode_segmentation::UnicodeSegmentation;

pub const MAX_SOURCE_GRAPHEMES: usize = 24_000;
pub const MAX_INPUT_GRAPHEMES: usize = 3_000_000;
pub const MAX_OUTPUT_GRAPHEMES: usize = 6_000_000;
pub const MAX_SOURCE_BYTES: usize = 1024 * 1024;
pub const MAX_REQUEST_BYTES: usize = 32 * 1024 * 1024;
pub const MAX_RESULT_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_LOGS: usize = 200;
pub const MAX_LOG_BYTES: usize = 64 * 1024;
pub const MAX_TOTAL_LOG_BYTES: usize = 1024 * 1024;
pub const MAX_DIAGNOSTICS: usize = 2_000;
pub const MAX_SAFE_INTEGER: i64 = (1_i64 << 53) - 1;
pub const MAX_LOCALE_BYTES: usize = 128;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScriptRequest {
    pub source: String,
    pub context: ScriptContext,
    pub default_locale: String,
}

impl Default for ScriptRequest {
    fn default() -> Self {
        Self {
            source: String::new(),
            context: ScriptContext::default(),
            default_locale: "en".into(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScriptContext {
    pub text: String,
    pub selection: String,
    pub cursor: ScriptCursor,
    pub file_name: String,
    pub eol: String,
    pub params: BTreeMap<String, String>,
    pub api: BTreeMap<String, String>,
}

impl Default for ScriptContext {
    fn default() -> Self {
        Self {
            text: String::new(),
            selection: String::new(),
            cursor: ScriptCursor::default(),
            file_name: "CurrentFile.txt".into(),
            eol: "\n".into(),
            params: BTreeMap::new(),
            api: BTreeMap::from([
                (
                    "replaceAllHint".into(),
                    "ctx.text = ctx.text.split(from).join(to)".into(),
                ),
                (
                    "normalizeEolHint".into(),
                    "ctx.text.replace(/\\r\\n|\\r|\\n/g, ctx.eol)".into(),
                ),
            ]),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ScriptCursor {
    pub line: u32,
    pub column: u32,
}

impl Default for ScriptCursor {
    fn default() -> Self {
        Self { line: 1, column: 1 }
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ScriptMode {
    Analyze,
    Transform,
    Hybrid,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ScriptStatus {
    Success,
    Failure,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ScriptSeverity {
    Info,
    Warning,
    Error,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScriptSummary {
    pub title: String,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScriptDiagnostic {
    pub id: String,
    pub line: i64,
    pub start_column: i64,
    pub end_column: i64,
    pub severity: ScriptSeverity,
    pub message: String,
    pub excerpt: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScriptResult {
    pub status: ScriptStatus,
    pub mode: ScriptMode,
    pub text: String,
    pub should_apply_text: bool,
    pub selection: Option<String>,
    pub summary: Option<ScriptSummary>,
    pub diagnostics: Vec<ScriptDiagnostic>,
    pub copy_text: Option<String>,
    pub logs: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ScriptError {
    pub code: String,
    pub message: String,
}

impl ScriptError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

impl std::fmt::Display for ScriptError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for ScriptError {}

pub fn prepare_request(mut request: ScriptRequest) -> Result<ScriptRequest, ScriptError> {
    check_source_bytes(&request.source)?;
    if request.context.cursor.line == 0 || request.context.cursor.column == 0 {
        return Err(ScriptError::new(
            "scriptInvalidContext",
            "脚本光标的行号和列号必须从 1 开始。",
        ));
    }
    if request.default_locale.is_empty()
        || request.default_locale.len() > MAX_LOCALE_BYTES
        || request.default_locale.parse::<Locale>().is_err()
    {
        return Err(ScriptError::new(
            "scriptInvalidLocale",
            "脚本排序使用的地区标识无效，或超过 128 字节。",
        ));
    }
    check_request_bytes(&request)?;
    request.source = trim_foundation(&sanitize_generated_source(&request.source)).to_owned();
    if request.source.is_empty() {
        return Err(ScriptError::new("scriptEmpty", "脚本内容为空。"));
    }
    if exceeds_graphemes(&request.source, MAX_SOURCE_GRAPHEMES) {
        return Err(ScriptError::new(
            "scriptSourceTooLarge",
            "脚本源码超过 24000 个用户感知字符。",
        ));
    }
    if exceeds_graphemes(&request.context.text, MAX_INPUT_GRAPHEMES) {
        return Err(ScriptError::new(
            "scriptInputTooLarge",
            "脚本输入超过 3000000 个用户感知字符。",
        ));
    }
    check_source_bytes(&request.source)?;
    check_request_bytes(&request)?;
    super::source_scan::validate_source(&request.source)?;
    Ok(request)
}

pub fn parse_output(
    value: Value,
    input: &str,
    mut logs: Vec<String>,
) -> Result<ScriptResult, ScriptError> {
    check_json_bytes(&value, MAX_RESULT_BYTES, "scriptResultBytesExceeded")?;
    logs.truncate(MAX_LOGS);
    let mut result = ScriptResult {
        status: ScriptStatus::Success,
        mode: ScriptMode::Transform,
        text: String::new(),
        should_apply_text: true,
        selection: None,
        summary: None,
        diagnostics: Vec::new(),
        copy_text: None,
        logs,
    };
    match value {
        Value::String(text) => result.text = text,
        Value::Object(fields) => {
            result.summary = parse_summary(fields.get("summary"));
            result.diagnostics = parse_diagnostics(fields.get("diagnostics"))?;
            result.copy_text = string_value(fields.get("copyText"));
            if let Some(text) = string_value(fields.get("text")) {
                result.text = text;
                result.selection = string_value(fields.get("selection"));
            } else {
                result.mode = parse_mode(fields.get("mode"));
                result.status = parse_status(fields.get("status"));
                let transform = fields.get("transform").and_then(Value::as_object);
                let transformed = transform.and_then(|fields| fields.get("text"));
                let transformed = string_value(transformed);
                result.selection = transform
                    .and_then(|fields| string_value(fields.get("selection")))
                    .or_else(|| string_value(fields.get("selection")));
                match result.mode {
                    ScriptMode::Analyze => {
                        result.text = input.to_owned();
                        result.should_apply_text = false;
                    }
                    ScriptMode::Transform => {
                        result.text = transformed.ok_or_else(|| {
                            ScriptError::new(
                                "scriptMissingTransformText",
                                "改写模式必须返回字符串类型的 transform.text。",
                            )
                        })?;
                    }
                    ScriptMode::Hybrid => {
                        result.should_apply_text = transformed.is_some();
                        result.text = transformed.unwrap_or_else(|| input.to_owned());
                    }
                }
            }
        }
        _ => {
            return Err(ScriptError::new(
                "scriptInvalidReturnValue",
                "脚本必须返回字符串或对象。",
            ));
        }
    }
    validate_result(&result)?;
    Ok(result)
}

pub fn validate_result(result: &ScriptResult) -> Result<(), ScriptError> {
    check_json_bytes(result, MAX_RESULT_BYTES, "scriptResultBytesExceeded")?;
    if (result.mode == ScriptMode::Analyze && result.should_apply_text)
        || (result.mode == ScriptMode::Transform && !result.should_apply_text)
        || result.logs.len() > MAX_LOGS
        || result.diagnostics.len() > MAX_DIAGNOSTICS
    {
        return Err(invalid_result());
    }
    if result.should_apply_text && exceeds_graphemes(&result.text, MAX_OUTPUT_GRAPHEMES) {
        return Err(output_too_large("脚本改写正文"));
    }
    if result
        .copy_text
        .as_ref()
        .is_some_and(|text| exceeds_graphemes(text, MAX_OUTPUT_GRAPHEMES))
    {
        return Err(output_too_large("脚本复制文字"));
    }
    if let Some(summary) = &result.summary {
        if summary.title.is_empty()
            || trim_foundation(&summary.title) != summary.title
            || summary
                .detail
                .as_ref()
                .is_some_and(|detail| detail.is_empty() || trim_foundation(detail) != detail)
        {
            return Err(invalid_result());
        }
    }
    for diagnostic in &result.diagnostics {
        for position in [
            diagnostic.line,
            diagnostic.start_column,
            diagnostic.end_column,
        ] {
            check_safe_integer(position)?;
        }
        if diagnostic.line <= 0
            || diagnostic.start_column < 1
            || diagnostic.end_column < diagnostic.start_column
            || diagnostic.message.is_empty()
            || trim_foundation(&diagnostic.message) != diagnostic.message
            || diagnostic
                .excerpt
                .as_ref()
                .is_some_and(|excerpt| excerpt.is_empty() || trim_foundation(excerpt) != excerpt)
        {
            return Err(invalid_result());
        }
    }
    if !result.should_apply_text
        && result.summary.is_none()
        && result.diagnostics.is_empty()
        && result.copy_text.as_ref().is_none_or(String::is_empty)
    {
        return Err(ScriptError::new(
            "scriptInvalidCommand",
            "分析模式必须返回摘要、诊断或非空复制文字中的至少一种。",
        ));
    }
    let mut log_bytes = 0usize;
    for log in &result.logs {
        log_bytes = log_bytes.saturating_add(log.len());
        if log.len() > MAX_LOG_BYTES || log_bytes > MAX_TOTAL_LOG_BYTES {
            return Err(ScriptError::new(
                "scriptLogBytesExceeded",
                "脚本日志超过单条 64 KiB 或合计 1 MiB 的字节限制。",
            ));
        }
    }
    Ok(())
}

fn parse_mode(value: Option<&Value>) -> ScriptMode {
    match value
        .and_then(Value::as_str)
        .map(str::to_lowercase)
        .as_deref()
    {
        Some("transform") => ScriptMode::Transform,
        Some("hybrid") => ScriptMode::Hybrid,
        _ => ScriptMode::Analyze,
    }
}

fn parse_status(value: Option<&Value>) -> ScriptStatus {
    match value
        .and_then(Value::as_str)
        .map(str::to_lowercase)
        .as_deref()
    {
        Some("failure") => ScriptStatus::Failure,
        _ => ScriptStatus::Success,
    }
}

fn parse_summary(value: Option<&Value>) -> Option<ScriptSummary> {
    match value? {
        Value::String(_) => Some(ScriptSummary {
            title: normalized_string(value)?,
            detail: None,
        }),
        Value::Object(fields) => Some(ScriptSummary {
            title: normalized_string(fields.get("title"))?,
            detail: normalized_string(fields.get("detail")),
        }),
        _ => None,
    }
}

fn parse_diagnostics(value: Option<&Value>) -> Result<Vec<ScriptDiagnostic>, ScriptError> {
    let Some(entries) = value.and_then(Value::as_array) else {
        return Ok(Vec::new());
    };
    // Swift's cast to [[String: Any]] fails for the whole mixed array.
    if entries.iter().any(|entry| !entry.is_object()) {
        return Ok(Vec::new());
    }
    let mut diagnostics = Vec::with_capacity(entries.len().min(MAX_DIAGNOSTICS));
    for (index, entry) in entries.iter().take(MAX_DIAGNOSTICS).enumerate() {
        let line = payload_integer(entry.get("line"), 0)?;
        let start = payload_integer(entry.get("startColumn"), 1)?.max(1);
        let end = payload_integer(entry.get("endColumn"), start + 1)?.max(start);
        let message = normalized_string(entry.get("message"));
        if line <= 0 || message.is_none() {
            continue;
        }
        let severity = match entry
            .get("severity")
            .and_then(Value::as_str)
            .map(str::to_lowercase)
            .as_deref()
        {
            Some("info") => ScriptSeverity::Info,
            Some("error") => ScriptSeverity::Error,
            _ => ScriptSeverity::Warning,
        };
        diagnostics.push(ScriptDiagnostic {
            id: string_value(entry.get("id"))
                .unwrap_or_else(|| format!("{line}:{start}-{end}:{index}")),
            line,
            start_column: start,
            end_column: end,
            severity,
            message: message.unwrap_or_default(),
            excerpt: normalized_string(entry.get("excerpt")),
        });
    }
    Ok(diagnostics)
}

fn payload_integer(value: Option<&Value>, fallback: i64) -> Result<i64, ScriptError> {
    let integer = match value {
        Some(Value::Number(number)) => {
            if let Some(integer) = number.as_i64() {
                integer
            } else if let Some(integer) = number.as_u64() {
                if integer > MAX_SAFE_INTEGER as u64 {
                    return Err(unsafe_number());
                }
                integer as i64
            } else {
                let number = number.as_f64().ok_or_else(unsafe_number)?;
                if !number.is_finite() || number.abs() > MAX_SAFE_INTEGER as f64 {
                    return Err(unsafe_number());
                }
                number.trunc() as i64
            }
        }
        Some(Value::String(value)) => value.parse::<i64>().unwrap_or(fallback),
        // Foundation bridges JavaScript booleans through NSNumber.intValue.
        Some(Value::Bool(value)) => i64::from(*value),
        _ => fallback,
    };
    check_safe_integer(integer)?;
    Ok(integer)
}

fn check_safe_integer(integer: i64) -> Result<(), ScriptError> {
    if !(-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(&integer) {
        return Err(unsafe_number());
    }
    Ok(())
}

fn string_value(value: Option<&Value>) -> Option<String> {
    value.and_then(Value::as_str).map(str::to_owned)
}

fn normalized_string(value: Option<&Value>) -> Option<String> {
    let value = trim_foundation(value.and_then(Value::as_str)?);
    (!value.is_empty()).then(|| value.to_owned())
}

fn exceeds_graphemes(text: &str, maximum: usize) -> bool {
    text.graphemes(true).take(maximum + 1).count() > maximum
}

fn check_source_bytes(source: &str) -> Result<(), ScriptError> {
    if source.len() > MAX_SOURCE_BYTES {
        return Err(ScriptError::new(
            "scriptSourceBytesExceeded",
            "脚本源码超过 1 MiB 的字节限制。",
        ));
    }
    Ok(())
}

fn check_request_bytes(request: &ScriptRequest) -> Result<(), ScriptError> {
    check_json_bytes(request, MAX_REQUEST_BYTES, "scriptRequestBytesExceeded")
}

fn check_json_bytes<T: Serialize>(
    value: &T,
    maximum: usize,
    code: &str,
) -> Result<(), ScriptError> {
    let writer = SizeLimitWriter {
        written: 0,
        maximum,
    };
    serde_json::to_writer(writer, value).map_err(|_| {
        let object = if code == "scriptRequestBytesExceeded" {
            "脚本请求"
        } else {
            "脚本返回"
        };
        ScriptError::new(
            code,
            format!(
                "{object}数据超过 {} MiB 的 JSON 字节限制。",
                maximum / 1024 / 1024
            ),
        )
    })
}

struct SizeLimitWriter {
    written: usize,
    maximum: usize,
}

impl io::Write for SizeLimitWriter {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let next = self.written.saturating_add(bytes.len());
        if next > self.maximum {
            return Err(io::Error::other("script JSON byte limit"));
        }
        self.written = next;
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

// Fixed Foundation CharacterSet.whitespacesAndNewlines: 25 White_Space
// scalars plus U+200B. FEFF is retained, including in summary/message.
pub(super) fn trim_foundation(text: &str) -> &str {
    text.trim_matches(|point| {
        matches!(
            point,
            '\u{0009}'..='\u{000d}' | '\u{0020}' | '\u{0085}' | '\u{00a0}'
                | '\u{1680}' | '\u{2000}'..='\u{200b}' | '\u{2028}'
                | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}'
        )
    })
}

fn sanitize_generated_source(source: &str) -> String {
    let mut source = source
        .split(|point| {
            matches!(
                point,
                '\n' | '\r' | '\u{000b}' | '\u{000c}' | '\u{0085}' | '\u{2028}' | '\u{2029}'
            )
        })
        .filter(|line| !trim_foundation(line).starts_with("```"))
        .collect::<Vec<_>>()
        .join("\n");
    let correct = r"/\[[^\]\r\n]+\]/g";
    for (from, to) in [
        (r"/[[^]\r\n]+]/g", correct),
        (r"/[[^[]\r\n]*]/g", correct),
        (r"/[[^[]\r\n]+]/g", correct),
        (r"/[[^\r\n]+]/g", correct),
        (r"([[^]\r\n]+])", r"(\[[^\]\r\n]+\])"),
        (r#"([[^"]\r\n]+])"#, r#"(\[[^"\]\r\n]+\])"#),
    ] {
        source = source.replace(from, to);
    }
    source
}

fn output_too_large(object: &str) -> ScriptError {
    ScriptError::new(
        "scriptOutputTooLarge",
        format!("{object}超过 6000000 个用户感知字符。"),
    )
}

fn invalid_result() -> ScriptError {
    ScriptError::new("scriptInvalidResult", "脚本结果字段或状态不符合执行协议。")
}

fn unsafe_number() -> ScriptError {
    ScriptError::new(
        "scriptUnsafeNumber",
        "脚本位置必须为有限且在安全整数范围内的数值。",
    )
}

#[cfg(test)]
#[path = "protocol_tests.rs"]
mod tests;
