use crate::files::FileError;
use icu_collator::{
    options::{CollatorOptions, Strength},
    preferences::CollationNumericOrdering,
    Collator, CollatorBorrowed, CollatorPreferences,
};
use icu_locale_core::Locale;
use std::cmp::Ordering;

pub(super) fn collator(locale: Option<&str>) -> Result<CollatorBorrowed<'static>, FileError> {
    let locale: Locale = locale
        .unwrap_or("und")
        .parse()
        .map_err(|_| FileError::new("workspaceLocale", "invalid locale"))?;
    let mut preferences = CollatorPreferences::from(locale);
    preferences.numeric_ordering = Some(CollationNumericOrdering::True);
    let mut options = CollatorOptions::default();
    options.strength = Some(Strength::Secondary);
    Collator::try_new(preferences, options)
        .map_err(|error| FileError::new("workspaceLocale", error.to_string()))
}

pub(super) fn compare_names(collator: &CollatorBorrowed<'_>, left: &str, right: &str) -> Ordering {
    // Only culturally equivalent names use a code-point tie break, making refreshes stable.
    collator.compare(left, right).then_with(|| left.cmp(right))
}
