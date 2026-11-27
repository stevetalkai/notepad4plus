// Source: fixed main PluginRegistry.swift:623/645; ICU4X 2.3.1 compiled-data API.
// This callback compares bounded text only. No Rust object is exposed to scripts.
use super::protocol::ScriptError;
use icu_collator::{
    options::{AlternateHandling, CaseLevel, CollatorOptions, Strength},
    preferences::{CollationCaseFirst, CollationNumericOrdering},
    Collator, CollatorBorrowed, CollatorPreferences,
};
use icu_locale_core::Locale;
use std::{cell::RefCell, cmp::Ordering, collections::HashMap};

pub(super) const MAX_COMPARE_BYTES: usize = 1024 * 1024;
const MAX_CACHE_ENTRIES: usize = 32;

#[derive(Clone, Eq, Hash, PartialEq)]
struct Profile {
    locale: String,
    numeric: bool,
    sensitivity: String,
    case_first: String,
    ignore_punctuation: bool,
}

pub(super) struct TextCollation {
    cache: RefCell<HashMap<Profile, CollatorBorrowed<'static>>>,
}

impl TextCollation {
    pub fn new(default_locale: &str) -> Result<Self, ScriptError> {
        validate_locale(default_locale)?;
        Ok(Self {
            cache: RefCell::new(HashMap::new()),
        })
    }

    // Mirrors the primitive options of the guest localeCompare callback.
    #[allow(clippy::too_many_arguments)]
    pub fn compare(
        &self,
        left: &str,
        right: &str,
        locale: &str,
        numeric: bool,
        sensitivity: &str,
        case_first: &str,
        ignore_punctuation: bool,
    ) -> Result<i32, ScriptError> {
        if left.len() > MAX_COMPARE_BYTES || right.len() > MAX_COMPARE_BYTES {
            return Err(ScriptError::new(
                "scriptExecution",
                "Text comparison exceeds 1 MiB per string",
            ));
        }
        let profile = Profile {
            locale: locale.to_owned(),
            numeric,
            sensitivity: sensitivity.to_owned(),
            case_first: case_first.to_owned(),
            ignore_punctuation,
        };
        let mut cache = self.cache.borrow_mut();
        if !cache.contains_key(&profile) {
            let locale = validate_locale(locale)?;
            let mut preferences = CollatorPreferences::from(locale);
            preferences.numeric_ordering = Some(if numeric {
                CollationNumericOrdering::True
            } else {
                CollationNumericOrdering::False
            });
            preferences.case_first = Some(match case_first {
                "upper" => CollationCaseFirst::Upper,
                "lower" => CollationCaseFirst::Lower,
                "false" => CollationCaseFirst::False,
                _ => return Err(invalid_options()),
            });
            let mut options = CollatorOptions::default();
            options.strength = Some(match sensitivity {
                "base" | "case" => Strength::Primary,
                "accent" => Strength::Secondary,
                "variant" => Strength::Tertiary,
                _ => return Err(invalid_options()),
            });
            options.case_level = Some(if sensitivity == "case" {
                CaseLevel::On
            } else {
                CaseLevel::Off
            });
            options.alternate_handling = Some(if ignore_punctuation {
                AlternateHandling::Shifted
            } else {
                AlternateHandling::NonIgnorable
            });
            let collator = Collator::try_new(preferences, options)
                .map_err(|error| ScriptError::new("scriptInvalidLocale", error.to_string()))?;
            if cache.len() == MAX_CACHE_ENTRIES {
                cache.clear();
            }
            cache.insert(profile.clone(), collator);
        }
        // Equal numeric/base strings must remain equal: no code-point tie break.
        Ok(match cache[&profile].compare(left, right) {
            Ordering::Less => -1,
            Ordering::Equal => 0,
            Ordering::Greater => 1,
        })
    }
}

fn validate_locale(locale: &str) -> Result<Locale, ScriptError> {
    if locale.is_empty() || locale.len() > super::protocol::MAX_LOCALE_BYTES {
        return Err(ScriptError::new("scriptInvalidLocale", "Invalid locale"));
    }
    locale
        .parse()
        .map_err(|_| ScriptError::new("scriptInvalidLocale", "Invalid locale"))
}

fn invalid_options() -> ScriptError {
    ScriptError::new("scriptExecution", "Invalid text comparison options")
}
