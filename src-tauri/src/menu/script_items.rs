use serde::Deserialize;
use std::collections::HashSet;
use tauri::{
    menu::{MenuItem, Submenu, SubmenuBuilder},
    AppHandle,
};

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScriptMenuEntry {
    pub slot: u8,
    #[serde(rename = "scriptId")]
    pub script_id: String,
    pub version: String,
    pub title: String,
    pub enabled: bool,
}

pub(super) fn validate(entries: &[ScriptMenuEntry]) -> Result<(), String> {
    let maximum = crate::scripts::library::PIN_LIMIT;
    let mut used = HashSet::new();
    if entries.len() > maximum
        || entries.iter().any(|entry| {
            !(1..=9).contains(&entry.slot)
                || !used.insert(entry.slot)
                || entry.script_id.is_empty()
                || entry.script_id.len() > 4096
                || entry.script_id.chars().any(char::is_control)
                || entry.version.is_empty()
                || entry.version.len() > 1024
                || entry.version.chars().any(char::is_control)
                || entry.title.trim().is_empty()
                || entry.title.len() > 4096
                || entry.title.chars().any(char::is_control)
        })
    {
        return Err("invalid numbered script menu".into());
    }
    Ok(())
}

pub(super) fn build(
    app: &AppHandle,
    title: &str,
    open: &str,
    entries: &[ScriptMenuEntry],
) -> tauri::Result<Submenu<tauri::Wry>> {
    let mut menu = SubmenuBuilder::new(app, title).text("open-script", open);
    if !entries.is_empty() {
        menu = menu.separator();
    }
    for entry in entries {
        menu = menu.item(&MenuItem::with_id(
            app,
            format!(
                "script-menu:{}",
                serde_json::to_string(&(&entry.script_id, entry.slot, &entry.version))
                    .expect("validated string fields serialize")
            ),
            &entry.title,
            entry.enabled,
            accelerator(entry.slot, cfg!(target_os = "macos")),
        )?);
    }
    menu.build()
}

fn accelerator(slot: u8, macos: bool) -> Option<String> {
    // Native Windows accelerators treat AltGraph as Ctrl+Alt. Those platforms
    // use the protected webview keyboard handler; menu clicks still work.
    macos.then(|| format!("Cmd+Alt+{slot}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn entry(slot: u8) -> ScriptMenuEntry {
        ScriptMenuEntry {
            slot,
            script_id: "user.script.saved".into(),
            version: "confirmed-version".into(),
            title: "脚本🙂 (⌘⌥9)".into(),
            enabled: true,
        }
    }
    #[test]
    fn one_free_item_can_use_any_valid_number_and_disabled_items_remain_visible() {
        assert!(validate(&[]).is_ok());
        for slot in 1..=9 {
            let mut value = entry(slot);
            value.enabled = false;
            assert!(validate(&[value]).is_ok());
        }
    }
    #[test]
    fn pro_and_retained_numbered_pins_fit_the_catalog_limit() {
        for count in 2..=5 {
            assert!(validate(&(1..=count).map(entry).collect::<Vec<_>>()).is_ok());
        }
    }
    #[test]
    fn wrong_numbers_extra_items_and_bad_titles_are_rejected() {
        assert!(validate(&[entry(0)]).is_err());
        assert!(validate(&[entry(10)]).is_err());
        assert!(validate(&(1..=6).map(entry).collect::<Vec<_>>()).is_err());
        assert!(validate(&[entry(1), entry(1)]).is_err());
        for title in ["", "  ", "bad\nline", "bad\0line"] {
            let mut value = entry(1);
            value.title = title.into();
            assert!(validate(&[value]).is_err());
        }
        let mut value = entry(1);
        value.title = "a".repeat(4097);
        assert!(validate(&[value]).is_err());
    }
    #[test]
    fn menu_entries_reject_unknown_fields_and_wrong_value_types() {
        assert!(serde_json::from_str::<ScriptMenuEntry>(
            r#"{"slot":1,"scriptId":"user.saved","version":"v1","title":"run","enabled":true}"#,
        )
        .is_ok());
        for source in [
            r#"{"slot":1,"scriptId":"user.saved","version":"v1","title":"run","enabled":true,"pro":true}"#,
            r#"{"slot":256,"scriptId":"user.saved","version":"v1","title":"run","enabled":true}"#,
            r#"{"slot":1,"scriptId":"user.saved","version":"v1","title":"run","enabled":"yes"}"#,
        ] {
            assert!(serde_json::from_str::<ScriptMenuEntry>(source).is_err());
        }
    }
    #[test]
    fn only_macos_installs_a_native_accelerator() {
        assert_eq!(accelerator(9, true).as_deref(), Some("Cmd+Alt+9"));
        assert!(accelerator(9, false).is_none());
    }
}
