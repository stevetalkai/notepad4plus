use super::models::{invalid, LibraryPlugin, PluginCategory, PluginKind, StoredPlugin};
use crate::files::FileError;
use serde::Deserialize;
use std::{collections::BTreeMap, time::SystemTime};

pub(super) const DRAFT_ID: &str = "user.custom.current-file";
const MAIN_COMMIT: &str = "de52d6964f6fe4254d6d852ae4e07829a6ee6ac0";
const CATALOG: &str = include_str!("../../../../src/features/scripts/catalogData.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Catalog {
    source_commit: String,
    default_script_id: String,
    plugins: Vec<CatalogPlugin>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogPlugin {
    id: String,
    name_key: String,
    summary_key: String,
    category: PluginCategory,
    source: String,
    editable: bool,
}

pub(super) fn now() -> f64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
        - 978_307_200.0
}

fn catalog() -> Result<Catalog, FileError> {
    let catalog: Catalog =
        serde_json::from_str(CATALOG).map_err(|error| invalid(error.to_string()))?;
    if catalog.source_commit != MAIN_COMMIT
        || catalog.default_script_id != DRAFT_ID
        || catalog.plugins.len() != 47
        || !catalog
            .plugins
            .first()
            .is_some_and(|plugin| plugin.id == DRAFT_ID && plugin.editable)
        || catalog
            .plugins
            .iter()
            .filter(|plugin| !plugin.editable)
            .count()
            != 46
    {
        return Err(invalid("fixed-main script catalog mismatch"));
    }
    Ok(catalog)
}

fn translations(locale: &str) -> Result<BTreeMap<String, String>, FileError> {
    let source = match locale {
        "en" => include_str!("../../../../src/i18n/locales/en.json"),
        "zh-Hans" => include_str!("../../../../src/i18n/locales/zh-Hans.json"),
        "sv" => include_str!("../../../../src/i18n/locales/sv.json"),
        "ja" => include_str!("../../../../src/i18n/locales/ja.json"),
        "ko" => include_str!("../../../../src/i18n/locales/ko.json"),
        "de" => include_str!("../../../../src/i18n/locales/de.json"),
        "fr" => include_str!("../../../../src/i18n/locales/fr.json"),
        "es" => include_str!("../../../../src/i18n/locales/es.json"),
        "it" => include_str!("../../../../src/i18n/locales/it.json"),
        "pt-BR" => include_str!("../../../../src/i18n/locales/pt-BR.json"),
        "ru" => include_str!("../../../../src/i18n/locales/ru.json"),
        _ => return Err(invalid("unsupported script-library locale")),
    };
    serde_json::from_str(source).map_err(|error| invalid(error.to_string()))
}

pub(super) fn plugins(locale: &str) -> Result<Vec<StoredPlugin>, FileError> {
    let table = translations(locale)?;
    catalog()?
        .plugins
        .into_iter()
        .map(|plugin| {
            let date = now();
            let shortcut_slot = match plugin.id.as_str() {
                "builtin.json-format-pretty" => Some(3),
                "builtin.json-minify" => Some(4),
                "builtin.to-uppercase" => Some(1),
                "builtin.to-lowercase" => Some(2),
                _ => None,
            };
            Ok(StoredPlugin {
                id: plugin.id,
                name: table
                    .get(&plugin.name_key)
                    .cloned()
                    .ok_or_else(|| invalid("missing script name"))?,
                summary: table
                    .get(&plugin.summary_key)
                    .cloned()
                    .ok_or_else(|| invalid("missing script summary"))?,
                source: plugin.source,
                is_enabled: true,
                kind: if plugin.editable {
                    PluginKind::User
                } else {
                    PluginKind::BuiltIn
                },
                category: plugin.category,
                updated_at: date,
                is_pinned: shortcut_slot.is_some(),
                pinned_at: shortcut_slot.map(|_| date),
                shortcut_slot,
                extra: BTreeMap::new(),
            })
        })
        .collect()
}

pub(super) fn response_plugins(plugins: &[StoredPlugin]) -> Result<Vec<LibraryPlugin>, FileError> {
    let keys: BTreeMap<_, _> = catalog()?
        .plugins
        .into_iter()
        .map(|p| (p.id.clone(), p))
        .collect();
    Ok(plugins
        .iter()
        .map(|plugin| {
            let original = keys.get(&plugin.id);
            LibraryPlugin {
                plugin: plugin.clone(),
                name_key: original.map(|p| p.name_key.clone()),
                summary_key: original.map(|p| p.summary_key.clone()),
                editable: plugin.kind == PluginKind::User,
            }
        })
        .collect())
}
