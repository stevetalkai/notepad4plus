// Main's script-plugins.json: a top-level array of ScriptPlugin without a
// version field (PluginTypes.swift). Main fails the whole array on one bad
// entry; the importer keeps every readable entry instead, falls back to
// `general` for unknown categories and reports what it skipped.
use super::report::{MacScript, MacScripts};
use crate::files::FileError;
use serde_json::{Map, Value};

const CATEGORIES: [&str; 7] = [
    "general",
    "extract",
    "encodeDecode",
    "namingStyle",
    "cjkTypography",
    "lineOps",
    "markdown",
];

pub fn parse(bytes: &[u8]) -> Result<MacScripts, FileError> {
    let value: Value = serde_json::from_slice(bytes)
        .map_err(|error| FileError::new("macImportScriptsInvalid", error.to_string()))?;
    // An object may be a future, versioned library format: refuse it whole.
    let Value::Array(items) = value else {
        return Err(FileError::new(
            "macImportScriptsUnsupported",
            "top-level array required",
        ));
    };
    let mut scripts = MacScripts::default();
    for item in items {
        match item
            .as_object()
            .and_then(|object| entry(object, &mut scripts))
        {
            Some(script) => scripts.entries.push(script),
            None => scripts.skipped += 1,
        }
    }
    Ok(scripts)
}

fn entry(object: &Map<String, Value>, scripts: &mut MacScripts) -> Option<MacScript> {
    let text = |name: &str| object.get(name).and_then(Value::as_str);
    let id = text("id").filter(|id| !id.trim().is_empty())?.to_string();
    let kind = match text("kind")? {
        "user" => "user",
        "builtIn" => "builtIn",
        _ => return None,
    };
    let source = match text("source") {
        Some(source) => source.to_string(),
        None if kind == "builtIn" => String::new(),
        None => return None,
    };
    let category = match object.get("category") {
        None | Some(Value::Null) => "general".to_string(),
        Some(Value::String(value)) if CATEGORIES.contains(&value.as_str()) => value.clone(),
        Some(_) => {
            scripts.unknown_categories += 1;
            "general".to_string()
        }
    };
    let updated_at = object
        .get("updatedAt")
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite())
        .unwrap_or(0.0);
    Some(MacScript {
        id,
        name: text("name").unwrap_or_default().to_string(),
        summary: text("summary").unwrap_or_default().to_string(),
        source,
        kind,
        category,
        is_enabled: object
            .get("isEnabled")
            .and_then(Value::as_bool)
            .unwrap_or(true),
        updated_at,
        was_pinned: object
            .get("isPinned")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}
