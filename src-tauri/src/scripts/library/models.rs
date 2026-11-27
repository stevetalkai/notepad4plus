use crate::files::FileError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
pub enum PluginKind {
    #[serde(rename = "builtIn")]
    BuiltIn,
    #[serde(rename = "user")]
    User,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PluginCategory {
    #[default]
    General,
    Extract,
    EncodeDecode,
    NamingStyle,
    CjkTypography,
    LineOps,
    Markdown,
}

/// This is the main branch's array-entry format, including Apple reference-date seconds.
/// Unknown user metadata is retained when a newer library is opened by this version.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredPlugin {
    pub id: String,
    pub name: String,
    pub summary: String,
    pub source: String,
    pub is_enabled: bool,
    pub kind: PluginKind,
    #[serde(default, deserialize_with = "deserialize_category")]
    pub category: PluginCategory,
    pub updated_at: f64,
    #[serde(default, deserialize_with = "deserialize_boolean")]
    pub is_pinned: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pinned_at: Option<f64>,
    #[serde(
        default,
        deserialize_with = "deserialize_slot",
        skip_serializing_if = "Option::is_none"
    )]
    pub shortcut_slot: Option<u8>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

fn deserialize_slot<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<u8>, D::Error> {
    let slot = Option::<i64>::deserialize(deserializer)?;
    Ok(slot
        .filter(|slot| (1..=9).contains(slot))
        .map(|slot| slot as u8))
}

fn deserialize_category<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<PluginCategory, D::Error> {
    Ok(Option::<PluginCategory>::deserialize(deserializer)?.unwrap_or_default())
}

fn deserialize_boolean<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<bool, D::Error> {
    Ok(Option::<bool>::deserialize(deserializer)?.unwrap_or(false))
}

impl StoredPlugin {
    pub(super) fn normalize(&mut self) -> Result<(), FileError> {
        if !self.updated_at.is_finite() || self.pinned_at.is_some_and(|date| !date.is_finite()) {
            return Err(invalid("finite script dates required"));
        }
        if !self
            .shortcut_slot
            .is_some_and(|slot| (1..=9).contains(&slot))
        {
            self.shortcut_slot = None;
        }
        self.pinned_at = if self.is_pinned {
            Some(self.pinned_at.unwrap_or(self.updated_at))
        } else {
            None
        };
        // These are response-only fields, never persistent user metadata.
        for key in [
            "id",
            "name",
            "summary",
            "source",
            "isEnabled",
            "kind",
            "category",
            "updatedAt",
            "isPinned",
            "pinnedAt",
            "shortcutSlot",
            "nameKey",
            "summaryKey",
            "editable",
        ] {
            self.extra.remove(key);
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryPlugin {
    #[serde(flatten)]
    pub plugin: StoredPlugin,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary_key: Option<String>,
    pub editable: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryResponse {
    pub plugins: Vec<LibraryPlugin>,
    pub selected_id: String,
    pub version: Option<String>,
    pub writable: bool,
    pub warning: Option<FileError>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LibraryLoadRequest {
    pub locale: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LibrarySaveRequest {
    pub version: Option<String>,
    pub plugins: Vec<StoredPlugin>,
    pub selected_id: String,
    pub locale: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SelectionPreference {
    pub selected_id: String,
}

pub(super) fn invalid(detail: impl Into<String>) -> FileError {
    FileError::new("scriptLibraryInvalid", detail)
}

pub(super) fn trim_selection(value: &str) -> &str {
    value.trim_matches(|c: char| c.is_whitespace() || c == '\u{200b}')
}

pub(super) fn resolve_selection(plugins: &[StoredPlugin], stored: Option<&str>) -> String {
    if let Some(id) = stored.map(trim_selection).filter(|id| !id.is_empty()) {
        if let Some(plugin) = plugins.iter().find(|plugin| same_id(&plugin.id, id)) {
            return plugin.id.clone();
        }
    }
    plugins
        .iter()
        .find(|plugin| plugin.id == super::defaults::DRAFT_ID)
        .or_else(|| plugins.first())
        .map(|plugin| plugin.id.clone())
        .unwrap_or_default()
}

pub(super) fn id_key(value: &str) -> String {
    icu_normalizer::ComposingNormalizer::new_nfc()
        .normalize(value)
        .into_owned()
}

pub(super) fn same_id(left: &str, right: &str) -> bool {
    left == right
        || icu_normalizer::ComposingNormalizer::new_nfc().normalize(left)
            == icu_normalizer::ComposingNormalizer::new_nfc().normalize(right)
}
