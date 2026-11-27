use crate::files::FileError;
use std::collections::BTreeMap;

pub(super) fn normalized_locale(locale: &str) -> &'static str {
    match locale {
        "zh-Hans" => "zh-Hans",
        "ja" => "ja",
        "ko" => "ko",
        "de" => "de",
        "fr" => "fr",
        "es" => "es",
        "it" => "it",
        "pt-BR" => "pt-BR",
        "ru" => "ru",
        "sv" => "sv",
        _ => "en",
    }
}

pub(super) fn labels(locale: &str, title: &str) -> Result<(String, String), FileError> {
    let source = match normalized_locale(locale) {
        "zh-Hans" => include_str!("../../../../src/i18n/locales/zh-Hans.json"),
        "ja" => include_str!("../../../../src/i18n/locales/ja.json"),
        "ko" => include_str!("../../../../src/i18n/locales/ko.json"),
        "de" => include_str!("../../../../src/i18n/locales/de.json"),
        "fr" => include_str!("../../../../src/i18n/locales/fr.json"),
        "es" => include_str!("../../../../src/i18n/locales/es.json"),
        "it" => include_str!("../../../../src/i18n/locales/it.json"),
        "pt-BR" => include_str!("../../../../src/i18n/locales/pt-BR.json"),
        "ru" => include_str!("../../../../src/i18n/locales/ru.json"),
        "sv" => include_str!("../../../../src/i18n/locales/sv.json"),
        _ => include_str!("../../../../src/i18n/locales/en.json"),
    };
    let table: BTreeMap<String, String> = serde_json::from_str(source)
        .map_err(|error| FileError::new("scriptPackageUnavailable", error.to_string()))?;
    let get = |key: &str| {
        table.get(key).cloned().ok_or_else(|| {
            FileError::new(
                "scriptPackageUnavailable",
                "missing native package-dialog translation",
            )
        })
    };
    Ok((get(title)?, get("app.script")?))
}
