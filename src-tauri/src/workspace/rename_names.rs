use crate::files::FileError;
use std::ffi::OsString;

pub(super) fn validated(value: &str) -> Result<OsString, FileError> {
    let name = value.trim();
    // Apply the portable filename restrictions on every platform. The native OS still
    // checks its volume's length/normalization rules; the webview never supplies a path.
    if name.is_empty()
        || matches!(name, "." | "..")
        || name.ends_with('.')
        || name
            .chars()
            .any(|c| c <= '\u{1f}' || "<>:\"/\\|?*".contains(c))
    {
        return Err(invalid());
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    if matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(prefix).is_some_and(|tail| {
            matches!(
                tail,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    }) {
        return Err(invalid());
    }
    Ok(name.into())
}

fn invalid() -> FileError {
    FileError::new(
        "workspaceNameInvalid",
        "a single portable, non-reserved filename is required",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_trimmed_and_single_portable_components_without_windows_devices() {
        for name in [
            "", " \n ", ".", "..", "../file", "a/b", "a\\b", "a\0b", "a:b", "a?b", "a*b", "a<b",
            "a>b", "a|b", "a\"b", "last.", "CON", "nul.txt", "Lpt9.log", "COM¹", "AUX .txt",
            "conin$",
        ] {
            assert_eq!(
                validated(name).unwrap_err().code,
                "workspaceNameInvalid",
                "{name:?}"
            );
        }
        for name in [
            ".hidden",
            "中文😀.txt",
            "CON-file",
            "COM10.txt",
            "file name.txt",
            "new.tar.gz",
        ] {
            assert_eq!(validated(name).unwrap(), OsString::from(name));
        }
        assert_eq!(
            validated(" \n new.txt\r\n").unwrap(),
            OsString::from("new.txt")
        );
    }
}
