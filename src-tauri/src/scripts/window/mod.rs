//! A local floating script window with a narrowly scoped main-window channel.
//! Tauri 2.12.1's cached WebviewWindowBuilder/API is the implementation source;
//! window construction uses a background command to avoid Windows UI deadlocks.

mod channel;
#[cfg(test)]
mod tests;

use crate::files::FileError;
pub use channel::Frame;
use channel::{ActionEvent, ActionLease, Channel};
use serde_json::Value;
use std::sync::{Arc, Mutex};
use tauri::{
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};

const SCRIPT_LABEL: &str = "script";

#[derive(Default)]
pub struct ScriptWindowState {
    channel: Arc<Channel>,
    window_gate: Mutex<()>,
}

impl ScriptWindowState {
    /// Manual cleanup if the embedding app destroys a script window itself.
    /// Windows created here already attach their own generation-aware listener.
    pub fn closed(&self) {
        self.channel.closed();
    }

    /// Main Destroyed cleanup. The embedding app destroys the actual child.
    pub fn shutdown(&self) {
        self.channel.shutdown();
    }
}

fn main_only(window: &WebviewWindow, state: &ScriptWindowState) -> Result<(), FileError> {
    if window.label() != "main" {
        return Err(unavailable(
            "only the main window may control the script window",
        ));
    }
    state.channel.host_alive()
}

fn window_session(window: &WebviewWindow) -> Result<String, FileError> {
    if window.label() != SCRIPT_LABEL {
        return Err(unavailable("only the script window may use this channel"));
    }
    let url = window.url().map_err(changed)?;
    session_from_url(&url)
}

fn session_from_url(url: &tauri::Url) -> Result<String, FileError> {
    let mut session = None;
    let mut view = None;
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "session" if session.is_none() => session = Some(value.into_owned()),
            "view" if view.is_none() => view = Some(value.into_owned()),
            "session" | "view" => return Err(changed("script window URL is ambiguous")),
            _ => {}
        }
    }
    if view.as_deref() != Some("script") {
        return Err(changed("script window view has changed"));
    }
    session
        .filter(|id| uuid::Uuid::parse_str(id).is_ok())
        .ok_or_else(|| changed("script window session is missing"))
}

fn authorize_script(
    window: &WebviewWindow,
    state: &ScriptWindowState,
    reading: bool,
) -> Result<String, FileError> {
    let id = window_session(window)?;
    state.channel.authorize(&id, reading)?;
    // WebviewWindow equality compares labels, not native instances. Check both
    // the command's original dispatcher URL and the currently registered URL.
    let current = window
        .app_handle()
        .get_webview_window(SCRIPT_LABEL)
        .ok_or_else(|| changed("script window no longer exists"))?;
    if window_session(&current)? != id {
        return Err(changed("script window has been replaced"));
    }
    state.channel.authorize(&id, reading)?;
    Ok(id)
}

/// Changes only presentation ownership. Business commands still authorize the
/// original main-window caller before using this helper.
pub fn presentation_parent(window: &WebviewWindow) -> WebviewWindow {
    if window.label() != "main" {
        return window.clone();
    }
    let app = window.app_handle();
    let Some(state) = app.try_state::<ScriptWindowState>() else {
        return window.clone();
    };
    let Some(script) = app.get_webview_window(SCRIPT_LABEL) else {
        return window.clone();
    };
    if script.is_visible().unwrap_or(false)
        && !script.is_minimized().unwrap_or(true)
        && authorize_script(&script, &state, false).is_ok()
    {
        script
    } else {
        window.clone()
    }
}

#[tauri::command(async)]
pub fn open_script_window(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, ScriptWindowState>,
) -> Result<String, FileError> {
    main_only(&window, &state)?;
    let _gate = state.window_gate.lock().map_err(unavailable)?;
    main_only(&window, &state)?;
    if let Some(existing) = app.get_webview_window(SCRIPT_LABEL) {
        let generation = authorize_script(&existing, &state, false)?;
        existing.show().map_err(unavailable)?;
        existing.unminimize().map_err(unavailable)?;
        existing.set_focus().map_err(unavailable)?;
        return Ok(generation);
    }
    let generation = state.channel.begin_window()?;
    let title = state.channel.title()?.unwrap_or_else(|| {
        app.config()
            .product_name
            .clone()
            .unwrap_or_else(|| app.package_info().name.clone())
    });
    let created = WebviewWindowBuilder::new(
        &app,
        SCRIPT_LABEL,
        WebviewUrl::App(format!("index.html?view=script&session={generation}").into()),
    )
    .title(title)
    .inner_size(680.0, 760.0)
    .min_inner_size(560.0, 640.0)
    .always_on_top(true)
    .visible(false)
    .build();
    let child = match created {
        Ok(child) => child,
        Err(error) => {
            state.channel.closed_generation(&generation);
            return Err(unavailable(error));
        }
    };
    let channel = state.channel.clone();
    let event_app = app.clone();
    let event_generation = generation.clone();
    child.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) && channel.closed_generation(&event_generation) {
            let _ = event_app.emit_to("main", "script-window-closed", &event_generation);
        }
    });
    if let Err(error) = state.channel.activate(&generation) {
        let _ = child.destroy();
        return Err(error);
    }
    // The hidden page can read its initial cached frame while being created,
    // but actions are unavailable until activation above has completed.
    authorize_script(&child, &state, false)?;
    child.show().map_err(unavailable)?;
    child.unminimize().map_err(unavailable)?;
    child.set_focus().map_err(unavailable)?;
    Ok(generation)
}

#[tauri::command(async)]
pub fn close_script_window(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, ScriptWindowState>,
) -> Result<(), FileError> {
    main_only(&window, &state)?;
    let _gate = state.window_gate.lock().map_err(unavailable)?;
    main_only(&window, &state)?;
    let Some(child) = app.get_webview_window(SCRIPT_LABEL) else {
        state.closed();
        return Ok(());
    };
    let generation = authorize_script(&child, &state, false)?;
    state.channel.begin_close(&generation)?;
    // Main calls this only after its business flush/ack. Destroy does not
    // re-enter the child's later CloseRequested save protection.
    if let Err(error) = child.destroy() {
        state.channel.resume(&generation);
        return Err(unavailable(error));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn read_script_window_state(
    window: WebviewWindow,
    state: State<'_, ScriptWindowState>,
) -> Result<Option<Frame>, FileError> {
    let generation = authorize_script(&window, &state, true)?;
    state.channel.read(&generation)
}

#[tauri::command(async)]
pub fn publish_script_window_state(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, ScriptWindowState>,
    frame: Value,
) -> Result<(), FileError> {
    main_only(&window, &state)?;
    let frame = state.channel.publish(frame)?;
    if let Some(child) = app.get_webview_window(SCRIPT_LABEL) {
        authorize_script(&child, &state, true)?;
        if let Some(title) = channel::window_title(&frame.state) {
            child.set_title(title).map_err(unavailable)?;
        }
        app.emit_to(SCRIPT_LABEL, "script-window-state", frame.as_ref())
            .map_err(unavailable)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn send_script_window_action(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, ScriptWindowState>,
    request: Value,
) -> Result<Value, FileError> {
    let generation = authorize_script(&window, &state, false)?;
    let request = channel::parse_request(request)?;
    if app.get_webview_window("main").is_none() {
        return Err(changed("main window no longer exists"));
    }
    authorize_script(&window, &state, false)?;
    let (id, receiver) = state.channel.begin_action(&generation)?;
    let _lease = ActionLease {
        channel: state.channel.clone(),
        id: id.clone(),
    };
    let deadline = state.channel.deadline(&id)?;
    app.emit_to("main", "script-window-action", ActionEvent { id, request })
        .map_err(unavailable)?;
    tauri::async_runtime::spawn_blocking(move || {
        receiver
            .recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
            .map_err(|_| changed("script window action timed out or closed"))?
    })
    .await
    .map_err(unavailable)?
}

#[tauri::command(async)]
pub fn finish_script_window_action(
    window: WebviewWindow,
    state: State<'_, ScriptWindowState>,
    id: String,
    response: Value,
) -> Result<(), FileError> {
    main_only(&window, &state)?;
    state.channel.finish(&id, response)
}

fn changed(error: impl std::fmt::Display) -> FileError {
    FileError::new("scriptWindowChanged", error.to_string())
}

fn unavailable(error: impl std::fmt::Display) -> FileError {
    FileError::new("scriptWindowUnavailable", error.to_string())
}
