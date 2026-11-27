use std::collections::HashMap;
use std::sync::Mutex;
mod script_items;
mod script_window_routes;
pub use script_items::ScriptMenuEntry;
use tauri::{
    menu::{MenuBuilder, MenuItem, PredefinedMenuItem, SubmenuBuilder},
    App, AppHandle, Emitter, Manager, WebviewWindow,
};

const LABEL_IDS: &[&str] = &[
    "file",
    "edit",
    "view",
    "help",
    "keyboard-shortcuts",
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
    "close",
    "reopen",
    "quit",
    "undo",
    "redo",
    "cut",
    "copy",
    "paste",
    "select-all",
    "find",
    "workspace-search",
    "quick-open",
    "commands",
    "replace",
    "duplicate-line",
    "delete-line",
    "move-line-up",
    "move-line-down",
    "join-lines",
    "comment",
    "indent",
    "outdent",
    "format",
    "goto-line",
    "goto-symbol",
    "workspace-locator",
    "reveal-workspace-document",
    "sidebar",
    "preview",
    "minimap",
    "theme",
    "word-wrap",
    "fold-all",
    "unfold-all",
    "about",
    "settings",
    "font-increase",
    "font-decrease",
    "font-reset",
    "normal-mode",
    "zen-mode",
    "minimal-mode",
    "editor-layout",
    "layout-single",
    "layout-columns",
    "layout-rows",
    "layout-grid",
    "move-tab-next-group",
    "toolbar-compact",
    "file-info",
    "toggle-bookmark",
    "next-bookmark",
    "previous-bookmark",
    "clear-bookmarks",
    "bookmarks",
    "scripts",
    "open-script",
    "ai",
    "ai-writing-assistant",
    "ai-op-translate",
    "ai-op-summarize",
    "ai-op-fix-grammar",
    "ai-op-improve-writing",
    "ai-op-explain-code",
    "ai-op-simplify",
    "ai-settings",
];

const AI_OPERATIONS: &[(&str, &str)] = &[
    ("ai-op-translate", "翻译…"),
    ("ai-op-summarize", "总结"),
    ("ai-op-fix-grammar", "修正语法"),
    ("ai-op-improve-writing", "改进写作"),
    ("ai-op-explain-code", "解释代码"),
    ("ai-op-simplify", "简化"),
];

/// Items an app wrapping this library adds to the File menu after "Export as
/// HTML…", as (id, fallback title); register them before the app starts.
static EXPORT_ITEMS: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

pub fn add_export_items(items: &[(&str, &str)]) {
    let mut registered = EXPORT_ITEMS.lock().unwrap_or_else(|x| x.into_inner());
    registered.extend(
        items
            .iter()
            .map(|(id, title)| ((*id).into(), (*title).into())),
    );
}

fn export_items() -> Vec<(String, String)> {
    EXPORT_ITEMS
        .lock()
        .unwrap_or_else(|x| x.into_inner())
        .clone()
}

pub(crate) fn is_export_item(id: &str) -> bool {
    export_items().iter().any(|(item, _)| item == id)
}

#[derive(Default)]
pub struct NativeMenuState(Mutex<MenuContents>);
#[derive(Clone, Default)]
struct MenuContents {
    labels: HashMap<String, String>,
    scripts: Vec<ScriptMenuEntry>,
}

fn validate_labels(
    labels: &HashMap<String, String>,
    extra: &[(String, String)],
) -> Result<(), String> {
    if labels.len() != LABEL_IDS.len() + extra.len()
        || LABEL_IDS.iter().any(|id| !labels.contains_key(*id))
        || extra.iter().any(|(id, _)| !labels.contains_key(id))
        || labels.values().any(|value| {
            value.trim().is_empty() || value.len() > 1024 || value.chars().any(char::is_control)
        })
    {
        return Err("invalid menu labels".into());
    }
    Ok(())
}

#[tauri::command]
pub fn set_menu_labels(
    app: AppHandle,
    window: WebviewWindow,
    state: tauri::State<'_, NativeMenuState>,
    labels: HashMap<String, String>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("main window required".into());
    }
    validate_labels(&labels, &export_items())?;
    // Keep label and item application in the same native order. A concurrent
    // language update must not install an older clone of the numbered menu.
    let mut contents = state.0.lock().map_err(|_| "native menu unavailable")?;
    contents.labels = labels;
    apply_labels(&app, &contents.labels, &contents.scripts).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_script_menu(
    app: AppHandle,
    window: WebviewWindow,
    state: tauri::State<'_, NativeMenuState>,
    entries: Vec<ScriptMenuEntry>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("main window required".into());
    }
    script_items::validate(&entries)?;
    let mut contents = state.0.lock().map_err(|_| "native menu unavailable")?;
    contents.scripts = entries;
    apply_labels(&app, &contents.labels, &contents.scripts).map_err(|error| error.to_string())
}

pub fn install(app: &App) -> tauri::Result<()> {
    apply_labels(app.handle(), &HashMap::new(), &[])?;
    app.on_menu_event(|app, event| {
        let script_focused = app
            .get_webview_window("script")
            .is_some_and(|window| window.is_focused().unwrap_or(false));
        let destination = script_window_routes::destination(script_focused, event.id().as_ref());
        if let Some(window) = app.get_webview_window(destination) {
            let _ = window.emit("app-menu", event.id().as_ref());
        }
    });
    Ok(())
}

fn apply_labels(
    app: &AppHandle,
    labels: &HashMap<String, String>,
    scripts: &[ScriptMenuEntry],
) -> tauri::Result<()> {
    let label = |id, fallback| labels.get(id).map(String::as_str).unwrap_or(fallback);
    let item = |id, title, shortcut| MenuItem::with_id(app, id, title, true, Some(shortcut));
    let file = SubmenuBuilder::new(app, label("file", "文件"))
        .item(&item("new", label("new", "新建"), "CmdOrCtrl+N")?)
        .item(&item("open", label("open", "打开…"), "CmdOrCtrl+O")?)
        .text("open-folder", label("open-folder", "打开文件夹…"))
        .text("recent", label("recent", "最近文件…"))
        .text(
            "workspace-records",
            label("workspace-records", "最近与收藏文件夹…"),
        )
        .separator()
        .text(
            "import-mac-data",
            label("import-mac-data", "从 macOS 版导入…"),
        )
        .separator()
        .item(&item("save", label("save", "保存"), "CmdOrCtrl+S")?)
        .item(&item(
            "save-as",
            label("save-as", "另存为…"),
            "CmdOrCtrl+Shift+S",
        )?)
        .separator()
        .item(&item(
            "print",
            label("print", "打印..."),
            "CmdOrCtrl+Alt+P",
        )?)
        .text("export-html", label("export-html", "导出为 HTML…"));
    let mut file = file;
    for (id, title) in export_items() {
        let title = labels.get(&id).cloned().unwrap_or(title);
        file = file.text(id, title);
    }
    let file = file
        .text("export-pdf", label("export-pdf", "导出为 PDF…"))
        .text(
            "export-long-image",
            label("export-long-image", "导出为长图…"),
        )
        .separator()
        .item(&item("close", label("close", "关闭标签"), "CmdOrCtrl+W")?)
        .item(&item(
            "reopen",
            label("reopen", "重新打开已关闭标签"),
            "CmdOrCtrl+Shift+T",
        )?)
        .separator()
        .item(&item(
            "file-info",
            label("file-info", "文件信息"),
            "CmdOrCtrl+Alt+I",
        )?)
        .text(
            "reveal-document",
            label("reveal-document", "打开文件所在位置"),
        )
        .text(
            "copy-document-path",
            label("copy-document-path", "复制文件路径"),
        );
    #[cfg(not(target_os = "macos"))]
    let file = file.item(&item("quit", label("quit", "退出"), "CmdOrCtrl+Q")?);
    let file = file.build()?;
    let edit = SubmenuBuilder::new(app, label("edit", "编辑"))
        .item(&item("undo", label("undo", "撤销"), "CmdOrCtrl+Z")?)
        .item(&item("redo", label("redo", "重做"), "CmdOrCtrl+Shift+Z")?)
        .separator()
        .item(&item("cut", label("cut", "剪切"), "CmdOrCtrl+X")?)
        .item(&item("copy", label("copy", "复制"), "CmdOrCtrl+C")?)
        .item(&item("paste", label("paste", "粘贴"), "CmdOrCtrl+V")?)
        .item(&PredefinedMenuItem::select_all(
            app,
            Some(label("select-all", "全选")),
        )?)
        .separator()
        .item(&item("find", label("find", "查找"), "CmdOrCtrl+F")?)
        .item(&item(
            "quick-open",
            label("quick-open", "切换文件…"),
            "CmdOrCtrl+P",
        )?)
        .item(&item(
            "commands",
            label("commands", "命令搜索"),
            "CmdOrCtrl+Shift+P",
        )?)
        .item(&item(
            "replace",
            label("replace", "替换"),
            "CmdOrCtrl+Alt+F",
        )?)
        .item(&item(
            "workspace-search",
            label("workspace-search", "搜索工作区"),
            "CmdOrCtrl+Shift+F",
        )?)
        .separator()
        .item(&item(
            "duplicate-line",
            label("duplicate-line", "复制当前行"),
            "CmdOrCtrl+D",
        )?)
        .item(&item(
            "delete-line",
            label("delete-line", "删除当前行"),
            "CmdOrCtrl+Shift+L",
        )?)
        .item(&item(
            "move-line-up",
            label("move-line-up", "向上移动行"),
            "CmdOrCtrl+Shift+Up",
        )?)
        .item(&item(
            "move-line-down",
            label("move-line-down", "向下移动行"),
            "CmdOrCtrl+Shift+Down",
        )?)
        .item(&item(
            "join-lines",
            label("join-lines", "合并行"),
            "CmdOrCtrl+J",
        )?)
        .item(&item(
            "comment",
            label("comment", "添加／取消行注释"),
            "CmdOrCtrl+/",
        )?)
        .separator()
        .text("indent", label("indent", "增加缩进"))
        .text("outdent", label("outdent", "减少缩进"))
        .text("format", label("format", "格式化文档"))
        .separator()
        .item(&item(
            "goto-line",
            label("goto-line", "跳转到行"),
            "CmdOrCtrl+L",
        )?)
        .item(&item(
            "goto-symbol",
            label("goto-symbol", "跳转到符号"),
            "CmdOrCtrl+Shift+O",
        )?)
        .item(&item(
            "workspace-locator",
            label("workspace-locator", "在文件夹中查找文件…"),
            "CmdOrCtrl+Shift+Alt+F",
        )?)
        .text(
            "reveal-workspace-document",
            label("reveal-workspace-document", "在文件夹中定位当前文件"),
        )
        .build()?;
    let editor_layout = SubmenuBuilder::new(app, label("editor-layout", "编辑器布局"))
        .text("layout-single", label("layout-single", "一组"))
        .text("layout-columns", label("layout-columns", "左右两栏"))
        .text("layout-rows", label("layout-rows", "上下两栏"))
        .text("layout-grid", label("layout-grid", "四格"))
        .build()?;
    let view = SubmenuBuilder::new(app, label("view", "显示"))
        .item(&editor_layout)
        .text(
            "move-tab-next-group",
            label("move-tab-next-group", "把标签页移到下一组"),
        )
        .text("toolbar-compact", label("toolbar-compact", "精简工具栏"))
        .separator()
        .item(&item(
            "toggle-bookmark",
            label("toggle-bookmark", "切换书签"),
            "CmdOrCtrl+Alt+K",
        )?)
        .item(&item(
            "next-bookmark",
            label("next-bookmark", "下一个书签"),
            "CmdOrCtrl+Shift+Alt+K",
        )?)
        .item(&item(
            "previous-bookmark",
            label("previous-bookmark", "上一个书签"),
            previous_bookmark_shortcut(),
        )?)
        .text("clear-bookmarks", label("clear-bookmarks", "清除全部书签"))
        .item(&item(
            "bookmarks",
            label("bookmarks", "显示书签…"),
            "CmdOrCtrl+Shift+B",
        )?)
        .separator()
        .text("normal-mode", label("normal-mode", "普通模式"))
        .item(&item(
            "zen-mode",
            label("zen-mode", "禅模式"),
            "CmdOrCtrl+Shift+K",
        )?)
        .text("minimal-mode", label("minimal-mode", "极简模式"))
        .separator()
        .text("sidebar", label("sidebar", "文件夹栏"))
        .text("preview", label("preview", "预览"))
        .text("minimap", label("minimap", "缩略图"))
        .text("theme", label("theme", "明暗外观"))
        .text("word-wrap", label("word-wrap", "自动换行"))
        .separator()
        .item(&item(
            "font-increase",
            label("font-increase", "增大字号"),
            "CmdOrCtrl+=",
        )?)
        .item(&item(
            "font-decrease",
            label("font-decrease", "缩小字号"),
            "CmdOrCtrl+-",
        )?)
        .item(&item(
            "font-reset",
            label("font-reset", "重置字号"),
            "CmdOrCtrl+0",
        )?)
        .separator()
        .text("fold-all", label("fold-all", "全部折叠"))
        .text("unfold-all", label("unfold-all", "全部展开"))
        .separator()
        .text("settings", label("settings", "设置"))
        .build()?;
    // Fixed main notePadApp AI menu (625-658); the disabled chat stays hidden.
    let mut ai = SubmenuBuilder::new(app, label("ai", "AI"))
        .text(
            "ai-writing-assistant",
            label("ai-writing-assistant", "AI 写作助手"),
        )
        .separator();
    for (id, fallback) in AI_OPERATIONS {
        ai = ai.text(*id, label(id, fallback));
    }
    let ai = ai
        .separator()
        .text("ai-settings", label("ai-settings", "AI 设置…"))
        .build()?;
    let menu = MenuBuilder::new(app);
    #[cfg(target_os = "macos")]
    let menu = menu.item(
        &SubmenuBuilder::new(app, "notePad++++ Dev")
            .text("about", label("about", "关于 notePad++++"))
            .separator()
            .item(&item(
                "quit",
                label("quit", "退出 notePad++++ Dev"),
                "CmdOrCtrl+Q",
            )?)
            .build()?,
    );
    let script_menu = script_items::build(
        app,
        label("scripts", "脚本"),
        label("open-script", "打开脚本窗口"),
        scripts,
    )?;
    let help = SubmenuBuilder::new(app, label("help", "帮助"))
        .item(&item(
            "keyboard-shortcuts",
            label("keyboard-shortcuts", "键盘快捷键…"),
            "CmdOrCtrl+Shift+/",
        )?)
        .build()?;
    app.set_menu(
        menu.item(&file)
            .item(&edit)
            .item(&ai)
            .item(&view)
            .item(&script_menu)
            .item(&help)
            .build()?,
    )?;
    Ok(())
}

fn previous_bookmark_shortcut() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "Cmd+Shift+Alt+Ctrl+K"
    }
    #[cfg(not(target_os = "macos"))]
    {
        "Ctrl+Shift+Alt+J"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn menu_labels_require_all_fixed_ids_and_plain_nonempty_titles() {
        let mut labels: HashMap<String, String> = LABEL_IDS
            .iter()
            .map(|id| ((*id).into(), "Menu".into()))
            .collect();
        assert!(validate_labels(&labels, &[]).is_ok());
        labels.insert("save".into(), "\nHidden".into());
        assert!(validate_labels(&labels, &[]).is_err());
        labels.insert("save".into(), "Save".into());
        labels.remove("open");
        labels.insert("other".into(), "Open".into());
        assert!(validate_labels(&labels, &[]).is_err());
    }

    #[test]
    fn registered_export_items_need_their_own_labels_and_route_to_the_main_window() {
        add_export_items(&[("export-sample", "Sample…")]);
        let extra = [("export-sample".to_string(), "Sample…".to_string())];
        let mut labels: HashMap<String, String> = LABEL_IDS
            .iter()
            .map(|id| ((*id).into(), "Menu".into()))
            .collect();
        assert!(validate_labels(&labels, &extra).is_err());
        labels.insert("export-sample".into(), "Export Sample…".into());
        assert!(validate_labels(&labels, &extra).is_ok());
        assert_eq!(
            script_window_routes::destination(true, "export-sample"),
            "main"
        );
    }
}
