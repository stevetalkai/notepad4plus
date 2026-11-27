use super::paths::error;
use crate::files::FileError;
use std::collections::BTreeMap;

pub(crate) fn label(locale: &str, key: &str) -> Result<String, FileError> {
    let source = match locale {
        "zh-Hans" => include_str!("../../../src/i18n/locales/zh-Hans.json"),
        "ja" => include_str!("../../../src/i18n/locales/ja.json"),
        "ko" => include_str!("../../../src/i18n/locales/ko.json"),
        "de" => include_str!("../../../src/i18n/locales/de.json"),
        "fr" => include_str!("../../../src/i18n/locales/fr.json"),
        "es" => include_str!("../../../src/i18n/locales/es.json"),
        "it" => include_str!("../../../src/i18n/locales/it.json"),
        "pt-BR" => include_str!("../../../src/i18n/locales/pt-BR.json"),
        "ru" => include_str!("../../../src/i18n/locales/ru.json"),
        "sv" => include_str!("../../../src/i18n/locales/sv.json"),
        _ => include_str!("../../../src/i18n/locales/en.json"),
    };
    let table: BTreeMap<String, String> =
        serde_json::from_str(source).map_err(|_| error("markdownPreviewUnavailable"))?;
    table
        .get(key)
        .cloned()
        .ok_or_else(|| error("markdownPreviewUnavailable"))
}
