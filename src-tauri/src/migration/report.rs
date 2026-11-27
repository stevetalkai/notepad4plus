// Data returned to the renderer. Paths never leave the native side: the
// source is identified only by the chosen file or folder name.
use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::BTreeMap;

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacImportSource {
    pub label: String,
    /// Recognized source formats, e.g. `plist(binary)`, for later version branches.
    pub formats: Vec<String>,
    pub preferences: Option<MacPreferences>,
    pub scripts: Option<MacScripts>,
    pub drafts: Option<Vec<MacDraft>>,
    /// Recognized but never imported data, counted by category.
    pub ignored: BTreeMap<&'static str, usize>,
    pub problems: Vec<SourceProblem>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacPreferences {
    /// Allow-listed UserDefaults keys with the original key names.
    pub values: Map<String, Value>,
    /// Allow-listed keys whose type did not match; reported, never guessed.
    pub skipped_keys: Vec<String>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacScripts {
    pub entries: Vec<MacScript>,
    pub skipped: usize,
    pub unknown_categories: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacScript {
    pub id: String,
    pub name: String,
    pub summary: String,
    pub source: String,
    pub kind: &'static str,
    pub category: String,
    pub is_enabled: bool,
    pub updated_at: f64,
    pub was_pinned: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacDraft {
    pub title: String,
    pub text: String,
    pub saved_text: String,
    pub is_pinned: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceProblem {
    /// `preferences`, `scripts` or `session`.
    pub source: &'static str,
    pub code: &'static str,
    pub detail: String,
}

impl SourceProblem {
    pub fn new(source: &'static str, code: &'static str, detail: impl Into<String>) -> Self {
        Self {
            source,
            code,
            detail: detail.into(),
        }
    }
}

pub fn count(ignored: &mut BTreeMap<&'static str, usize>, category: &'static str, amount: usize) {
    if amount > 0 {
        *ignored.entry(category).or_default() += amount;
    }
}
