// UserDefaults property list (binary from a direct copy, XML from
// `defaults export`). Only allow-listed keys are read; every other key is
// either counted as recognized-but-ignored or skipped silently. Purchase,
// trial, analytics and Keychain data are never imported.
use super::report::{count, MacPreferences};
use crate::files::FileError;
use plist::Value as Plist;
use serde_json::{json, Value};
use std::{collections::BTreeMap, io::Cursor};

#[derive(Clone, Copy)]
enum Kind {
    Bool,
    Int,
    Number,
    Text,
    Ints,
    Texts,
    SnippetData,
}

// Source: source-r14-data.md §2.3 groups A–G, keys marked import or optional.
const ALLOWED: &[(&str, Kind)] = &[
    ("editor.fontSize", Kind::Int),
    ("editor.tabSize", Kind::Int),
    ("editor.minimap", Kind::Bool),
    ("editor.lineNumbers", Kind::Bool),
    ("editor.renderWhitespace", Kind::Text),
    ("editor.autoSaveInterval", Kind::Int),
    ("editor.snapshotRetentionCount", Kind::Int),
    ("editor.showRulers", Kind::Bool),
    ("editor.rulers", Kind::Ints),
    ("editor.stickyScroll", Kind::Bool),
    ("editor.bracketPairColorization", Kind::Bool),
    ("editor.autoClosingBrackets", Kind::Bool),
    ("editor.indentGuides", Kind::Bool),
    ("editor.cursorBlinking", Kind::Text),
    ("editor.scrollBeyondLastLine", Kind::Bool),
    ("editor.fontLigatures", Kind::Bool),
    ("editor.highlightFullwidthPunctuation", Kind::Bool),
    ("editor.fullwidthPunctuationHighlightScope", Kind::Text),
    ("com.yyl.notePadPlusPlusPlus.activeThemeID", Kind::Text),
    ("selectedIconPackID", Kind::Text),
    ("minimalMode.backgroundID", Kind::Text),
    ("minimalMode.usesCustomBackground", Kind::Bool),
    ("minimalMode.customBackgroundHex", Kind::Text),
    ("minimalMode.textColorID", Kind::Text),
    ("minimalMode.usesCustomTextColor", Kind::Bool),
    ("minimalMode.customTextColorHex", Kind::Text),
    ("minimalMode.fontSize", Kind::Int),
    ("notePadPlusPlusPlus.wordWrapEnabled", Kind::Bool),
    (
        "notePadPlusPlusPlus.largeFileModeNoticeSuppressed",
        Kind::Bool,
    ),
    ("workspace.sidebar.width", Kind::Number),
    ("com.yyl.notePadPlusPlusPlus.snippets", Kind::SnippetData),
    ("notePadPlusPlusPlus.searchHistory", Kind::Texts),
    ("notePadPlusPlusPlus.selectedScriptID", Kind::Text),
    ("sqlTablePreviewEnabled", Kind::Bool),
    ("notepad.json.remoteURLHistory", Kind::Texts),
    ("notePadPlusPlusPlus.exportWatermark.hideNotice", Kind::Bool),
    ("notePadPlusPlusPlus.aiBaseURL", Kind::Text),
    ("notePadPlusPlusPlus.aiModel", Kind::Text),
    ("notePadPlusPlusPlus.aiTranslateTarget", Kind::Text),
];

/// Recognized data that the rewrite does not import, counted for the report.
fn ignored_category(key: &str) -> Option<&'static str> {
    let exact = |names: &[&str]| names.contains(&key);
    if key == "notePadPlusPlusPlus.workflowPinnedTemplateTimestamps"
        || key.starts_with("pipeline.batch.")
    {
        Some("pipelines")
    } else if key.starts_with("notePadPlusPlusPlus.cloudSync.")
        || key.starts_with("notePadPlusPlusPlus.cloudDocumentSync.")
        || key == "workspace.sidebar.iCloudSyncHintDismissed"
    {
        Some("cloudSync")
    } else if key == "com.yyl.notePadPlusPlusPlus.entitlement"
        || key.starts_with("com.yyl.notePadPlusPlusPlus.analytics.")
        || key == "keychain.dpMigration.v1"
    {
        Some("license")
    } else if key.starts_with("notePadPlusPlusPlus.analytics.") || key.starts_with("appRating.") {
        Some("analytics")
    } else if exact(&[
        "notePadPlusPlusPlus.aiUsageDate",
        "notePadPlusPlusPlus.aiUsageCount",
    ]) {
        Some("aiUsage")
    } else if exact(&[
        "com.yyl.notePadPlusPlusPlus.recentFiles",
        "notePadPlusPlusPlus.securityBookmarksByPath",
        "notePadPlusPlusPlus.lastOpenedPath",
        "notePadPlusPlusPlus.markdownAssetDirectoryBookmarks",
        "notePadPlusPlusPlus.lastMarkdownAssetDirectoryPath",
        "app.xml_validation_last_rule",
        "app.xml_validation_directory_bookmarks",
    ]) {
        Some("fileAccess")
    } else if key == "notePadPlusPlusPlus.columnSelectionEnabled" {
        Some("columnSelection")
    } else if key.starts_with("workspaceSearch.") || key.starts_with("batch.") {
        Some("filters")
    } else if key == "notePadPlusPlusPlus.fileTypeAssociations" {
        Some("fileTypes")
    } else if exact(&[
        "notePadPlusPlusPlus.recentWorkspaces",
        "notePadPlusPlusPlus.favoriteWorkspaces",
        "notePadPlusPlusPlus.bookmarkedWorkspaces",
    ]) {
        Some("workspaces")
    } else {
        None
    }
}

/// `bplist00` header for a copied file, XML for `defaults export`.
pub fn format(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"bplist00") {
        return Some("binary");
    }
    let text = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let start = text
        .iter()
        .position(|byte| !byte.is_ascii_whitespace())
        .unwrap_or(text.len());
    let head = &text[start..];
    [&b"<?xml"[..], b"<!DOCTYPE plist", b"<plist"]
        .iter()
        .any(|prefix| head.starts_with(prefix))
        .then_some("xml")
}

pub fn parse(
    bytes: &[u8],
    ignored: &mut BTreeMap<&'static str, usize>,
) -> Result<(MacPreferences, &'static str), FileError> {
    let format = format(bytes).ok_or_else(invalid)?;
    let root = Plist::from_reader(Cursor::new(bytes))
        .map_err(|error| FileError::new("macImportPlistInvalid", error.to_string()))?;
    let dictionary = root.into_dictionary().ok_or_else(invalid)?;
    let mut preferences = MacPreferences::default();
    for (key, value) in dictionary.iter() {
        if let Some((_, kind)) = ALLOWED.iter().find(|(name, _)| name == key) {
            match convert(value, *kind) {
                Some(converted) => {
                    preferences.values.insert(key.clone(), converted);
                }
                None => preferences.skipped_keys.push(key.clone()),
            }
        } else if let Some(category) = ignored_category(key) {
            count(ignored, category, 1);
        }
    }
    Ok((preferences, format))
}

fn invalid() -> FileError {
    FileError::new("macImportPlistInvalid", "property list dictionary required")
}

fn integer(value: &Plist) -> Option<i64> {
    match value {
        Plist::Integer(number) => number.as_signed(),
        _ => None,
    }
}

fn convert(value: &Plist, kind: Kind) -> Option<Value> {
    match kind {
        Kind::Bool => match value {
            Plist::Boolean(flag) => Some(json!(flag)),
            // `defaults write -int` style values are accepted only as 0/1.
            Plist::Integer(_) => match integer(value)? {
                0 => Some(json!(false)),
                1 => Some(json!(true)),
                _ => None,
            },
            _ => None,
        },
        Kind::Int => integer(value).map(|number| json!(number)),
        Kind::Number => match value {
            Plist::Real(number) if number.is_finite() => Some(json!(number)),
            Plist::Integer(_) => integer(value).map(|number| json!(number as f64)),
            _ => None,
        },
        Kind::Text => match value {
            Plist::String(text) => Some(json!(text)),
            _ => None,
        },
        Kind::Ints => value
            .as_array()?
            .iter()
            .map(integer)
            .collect::<Option<Vec<_>>>()
            .map(|numbers| json!(numbers)),
        Kind::Texts => value
            .as_array()?
            .iter()
            .map(|item| item.as_string().map(str::to_string))
            .collect::<Option<Vec<_>>>()
            .map(|texts| json!(texts)),
        Kind::SnippetData => snippets(value.as_data()?),
    }
}

/// Main stores snippets as JSON inside a Data value:
/// `[{id: uppercase UUID, name, prefix, content}]`.
fn snippets(bytes: &[u8]) -> Option<Value> {
    let entries: Vec<serde_json::Map<String, Value>> = serde_json::from_slice(bytes).ok()?;
    let mut result = Vec::with_capacity(entries.len());
    for entry in entries {
        let field = |name: &str| entry.get(name).and_then(Value::as_str).map(str::to_string);
        result.push(json!({
            "id": field("id")?,
            "name": field("name")?,
            "prefix": field("prefix")?,
            "content": field("content")?,
        }));
    }
    Some(Value::Array(result))
}
