// File/view commands keep their application-wide target. Text commands and
// numbered script actions belong to the focused script window, which flushes
// its source before asking the main controller to execute anything.
const MAIN_ACTIONS: &[&str] = &[
    "new",
    "open",
    "open-folder",
    "recent",
    "workspace-records",
    "import-mac-data",
    "reveal-document",
    "copy-document-path",
    "save",
    "save-as",
    "print",
    "export-html",
    "export-pdf",
    "export-long-image",
    "reopen",
    "open-script",
    "sidebar",
    "minimap",
    "theme",
    "word-wrap",
    "settings",
    "keyboard-shortcuts",
    "about",
    "normal-mode",
    "zen-mode",
    "minimal-mode",
    "font-increase",
    "font-decrease",
    "font-reset",
];

pub(super) fn destination(script_focused: bool, action: &str) -> &'static str {
    // AI operations always work on the main window's document.
    if script_focused
        && !MAIN_ACTIONS.contains(&action)
        && !super::is_export_item(action)
        && !action.starts_with("ai-")
    {
        "script"
    } else {
        "main"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn focused_script_text_and_close_never_edit_or_close_the_body() {
        for action in [
            "cut",
            "paste",
            "uppercase",
            "close",
            "quit",
            "script-menu:entry",
        ] {
            assert_eq!(destination(true, action), "script");
            assert_eq!(destination(false, action), "main");
        }
        for action in ["new", "open", "save", "open-script", "keyboard-shortcuts"] {
            assert_eq!(destination(true, action), "main");
        }
    }
    #[test]
    fn all_published_shortcuts_keep_their_expected_window() {
        let cases = [
            ("keyboard-shortcuts", "main"),
            ("commands", "script"),
            ("new", "main"),
            ("open", "main"),
            ("save", "main"),
            ("save-as", "main"),
            ("close", "script"),
            ("reopen", "main"),
            ("file-info", "script"),
            ("print", "main"),
            ("quit", "script"),
            ("undo", "script"),
            ("redo", "script"),
            ("cut", "script"),
            ("copy", "script"),
            ("paste", "script"),
            ("select-all", "script"),
            ("duplicate-line", "script"),
            ("delete-line", "script"),
            ("move-line-up", "script"),
            ("move-line-down", "script"),
            ("join-lines", "script"),
            ("comment", "script"),
            ("find", "script"),
            ("replace", "script"),
            ("quick-open", "script"),
            ("goto-symbol", "script"),
            ("goto-line", "script"),
            ("workspace-locator", "script"),
            ("workspace-search", "script"),
            ("zen-mode", "main"),
            ("font-increase", "main"),
            ("font-decrease", "main"),
            ("font-reset", "main"),
            ("toggle-bookmark", "script"),
            ("next-bookmark", "script"),
            ("previous-bookmark", "script"),
            ("bookmarks", "script"),
        ];
        assert_eq!(cases.len(), 38);
        for (id, script_destination) in cases {
            assert_eq!(destination(false, id), "main", "{id}");
            assert_eq!(destination(true, id), script_destination, "{id}");
        }
        for slot in 1..=9 {
            let id = format!("script-menu:{slot}");
            assert_eq!(destination(false, &id), "main");
            assert_eq!(destination(true, &id), "script");
        }
    }
}
