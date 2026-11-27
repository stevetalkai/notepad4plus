use super::{
    protocol::{ScriptError, ScriptRequest},
    ScriptExecutions, ScriptUpdate,
};
use tauri::{State, WebviewWindow};

fn check_window(window: &WebviewWindow) -> Result<(), ScriptError> {
    if window.label() != "main" {
        return Err(ScriptError::new(
            "scriptPermission",
            "此窗口不能执行普通脚本。",
        ));
    }
    Ok(())
}

#[tauri::command]
pub fn get_script_default_locale(window: WebviewWindow) -> Result<String, ScriptError> {
    check_window(&window)?;
    super::default_locale::current()
}

#[tauri::command(async)]
pub fn start_script(
    window: WebviewWindow,
    state: State<'_, ScriptExecutions>,
    request: ScriptRequest,
) -> Result<ScriptUpdate, ScriptError> {
    check_window(&window)?;
    state.start(request)
}

#[tauri::command(async)]
pub fn read_script_result(
    window: WebviewWindow,
    state: State<'_, ScriptExecutions>,
    run_id: String,
) -> Result<ScriptUpdate, ScriptError> {
    check_window(&window)?;
    state.read(&run_id)
}

#[tauri::command(async)]
pub fn cancel_script(
    window: WebviewWindow,
    state: State<'_, ScriptExecutions>,
    run_id: String,
) -> Result<bool, ScriptError> {
    check_window(&window)?;
    state.cancel(&run_id)
}
