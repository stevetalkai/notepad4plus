use super::protocol::{ScriptError, MAX_LOCALE_BYTES};
use icu_locale_core::Locale;

// Read the user's platform comparison locale before freezing an execution.
// The UI language preference never participates in this lookup.
pub(super) fn current() -> Result<String, ScriptError> {
    normalize(&platform_locale()?)
}

fn normalize(raw: &str) -> Result<String, ScriptError> {
    if raw.is_empty() || raw.len() > MAX_LOCALE_BYTES {
        return Err(invalid());
    }
    let (base, modifier) = raw.split_once('@').unwrap_or((raw, ""));
    let base = base.split('.').next().unwrap_or(base);
    if matches!(base, "C" | "POSIX") {
        return Ok("und".into());
    }
    let mut parts: Vec<_> = base.split(['_', '-']).collect();
    if let Some(script) = match modifier {
        "latin" => Some("Latn"),
        "cyrillic" => Some("Cyrl"),
        _ => None,
    } {
        if parts.len() > 1 && parts[1].len() != 4 {
            parts.insert(1, script);
        } else if parts.len() == 1 {
            parts.push(script);
        }
    }
    parts
        .join("-")
        .parse::<Locale>()
        .map(|locale| locale.to_string())
        .map_err(|_| invalid())
}

#[cfg(target_os = "macos")]
fn platform_locale() -> Result<String, ScriptError> {
    Ok(objc2_foundation::NSLocale::currentLocale()
        .localeIdentifier()
        .to_string())
}

#[cfg(target_os = "linux")]
fn platform_locale() -> Result<String, ScriptError> {
    for key in ["LC_ALL", "LC_COLLATE", "LANG"] {
        if let Some(value) = std::env::var_os(key) {
            let value = value.into_string().map_err(|_| invalid())?;
            if !value.is_empty() {
                return Ok(value);
            }
        }
    }
    Ok("C".into())
}

#[cfg(windows)]
fn platform_locale() -> Result<String, ScriptError> {
    let mut name = [0_u16; 85]; // LOCALE_NAME_MAX_LENGTH, including NUL.
    let count = unsafe {
        windows_sys::Win32::Globalization::GetUserDefaultLocaleName(
            name.as_mut_ptr(),
            name.len() as i32,
        )
    };
    if count < 1 || count as usize > name.len() {
        return Err(invalid());
    }
    if count == 1 {
        return Ok("und".into());
    }
    String::from_utf16(&name[..count as usize - 1]).map_err(|_| invalid())
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
fn platform_locale() -> Result<String, ScriptError> {
    Err(invalid())
}

fn invalid() -> ScriptError {
    ScriptError::new(
        "scriptInvalidLocale",
        "无法读取有效的系统文字比较地区，请检查系统地区设置。",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_platform_names_without_using_application_language() {
        for (input, output) in [
            ("en_US", "en-US"),
            ("pt_BR.UTF-8", "pt-BR"),
            ("sv-SE", "sv-SE"),
            ("sr_RS.UTF-8@latin", "sr-Latn-RS"),
            ("sr_RS@cyrillic", "sr-Cyrl-RS"),
            ("C.UTF-8", "und"),
            ("POSIX", "und"),
        ] {
            assert_eq!(normalize(input).unwrap(), output);
        }
        assert!(normalize("").is_err());
        assert!(normalize("this locale is invalid").is_err());
        assert!(normalize(&"x".repeat(129)).is_err());
    }

    #[test]
    fn development_host_returns_a_valid_locale() {
        assert!(current().unwrap().parse::<Locale>().is_ok());
    }
}
