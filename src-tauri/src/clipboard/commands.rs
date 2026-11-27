#[cfg(not(target_os = "linux"))]
use super::storage;
use super::{metadata, ClipboardError, ClipboardText, NativeClipboard};
#[cfg(not(target_os = "linux"))]
use clipboard_rs::ClipboardContext;
use tauri::{State, WebviewWindow};

fn check_window(window: &WebviewWindow) -> Result<(), ClipboardError> {
    if window.label() != "main" {
        return Err(ClipboardError::new(
            "clipboardUnavailable",
            "clipboard access is restricted to the main window",
        ));
    }
    Ok(())
}

#[cfg(not(target_os = "linux"))]
pub(super) fn with_context<T>(
    state: &NativeClipboard,
    action: impl FnOnce(&ClipboardContext) -> Result<T, ClipboardError>,
) -> Result<T, ClipboardError> {
    let mut state = state.0.lock().map_err(|_| {
        ClipboardError::new("clipboardUnavailable", "clipboard state is unavailable")
    })?;
    if state.is_none() {
        *state = Some(ClipboardContext::new().map_err(|_| {
            ClipboardError::new("clipboardUnavailable", "system clipboard is unavailable")
        })?);
    }
    action(state.as_ref().expect("clipboard context was initialized"))
}

#[tauri::command(async)]
#[cfg(not(target_os = "linux"))]
pub fn read_clipboard_text(
    window: WebviewWindow,
    state: State<'_, NativeClipboard>,
) -> Result<ClipboardText, ClipboardError> {
    check_window(&window)?;
    with_context(&state, storage::read)
}

#[tauri::command(async)]
#[cfg(not(target_os = "linux"))]
pub fn write_clipboard_text(
    window: WebviewWindow,
    state: State<'_, NativeClipboard>,
    request: ClipboardText,
) -> Result<ClipboardText, ClipboardError> {
    check_window(&window)?;
    metadata::validate_request(&request)?;
    with_context(&state, |context| storage::write(context, &request))
}

#[tauri::command]
#[cfg(target_os = "linux")]
pub async fn read_clipboard_text(
    window: WebviewWindow,
    state: State<'_, NativeClipboard>,
) -> Result<ClipboardText, ClipboardError> {
    check_window(&window)?;
    let lease = super::linux_data::OperationLease::acquire(state.0.clone())?;
    super::linux::execute(window, None, lease).await
}

#[tauri::command]
#[cfg(target_os = "linux")]
pub async fn write_clipboard_text(
    window: WebviewWindow,
    state: State<'_, NativeClipboard>,
    request: ClipboardText,
) -> Result<ClipboardText, ClipboardError> {
    check_window(&window)?;
    metadata::validate_request(&request)?;
    let lease = super::linux_data::OperationLease::acquire(state.0.clone())?;
    super::linux::execute(window, Some(request), lease).await
}
