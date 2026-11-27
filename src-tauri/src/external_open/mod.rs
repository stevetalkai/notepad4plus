mod arguments;
mod queue;
pub(crate) mod read;
#[cfg(test)]
mod tests;

use crate::{
    files::{self, FileError},
    scripts::packages,
};
use queue::Kind;
pub use queue::{ExternalFile, ExternalOpenFiles};
use std::{ffi::OsString, path::Path};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

pub fn initial_queue() -> ExternalOpenFiles {
    let queue = ExternalOpenFiles::default();
    let cwd = std::env::current_dir().unwrap_or_default();
    // main.rs checks worker_entry before this function is ever reached.
    let _ = queue.enqueue(std::env::args_os().skip(1), &cwd);
    queue
}

pub fn receive_arguments(app: &AppHandle, arguments: Vec<String>, cwd: String) {
    if let Some(queue) = app.try_state::<ExternalOpenFiles>() {
        let changed = queue.enqueue(
            arguments.into_iter().skip(1).map(OsString::from),
            Path::new(&cwd),
        );
        restore_window(app);
        if changed.unwrap_or(false) {
            notify(app);
        }
    }
}

#[cfg(target_os = "macos")]
pub fn receive_urls(app: &AppHandle, urls: Vec<tauri::Url>) {
    if let Some(queue) = app.try_state::<ExternalOpenFiles>() {
        let changed = queue.enqueue(
            urls.into_iter().map(|url| OsString::from(url.as_str())),
            Path::new("/"),
        );
        restore_window(app);
        if changed.unwrap_or(false) {
            notify(app);
        }
    }
}

/// Files dropped on the main window that are not inserted as Markdown images.
pub(crate) fn receive_paths(app: &AppHandle, paths: Vec<std::path::PathBuf>) {
    if let Some(queue) = app.try_state::<ExternalOpenFiles>() {
        // Absolute native paths; `--` keeps names that begin with '-' literal.
        let arguments =
            std::iter::once(OsString::from("--")).chain(paths.into_iter().map(OsString::from));
        if queue.enqueue(arguments, Path::new("/")).unwrap_or(false) {
            notify(app);
        }
    }
}

pub fn restore_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn notify(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        // A wake-up only; names and opaque identities are fetched through the
        // main-window command. No user path is emitted to any other webview.
        let _ = window.emit("external-open-files", ());
    }
}

fn main_window(window: &WebviewWindow) -> Result<(), FileError> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(queue::unavailable())
    }
}

#[tauri::command]
pub fn list_external_open_files(
    window: WebviewWindow,
    state: State<'_, ExternalOpenFiles>,
) -> Result<Vec<ExternalFile>, FileError> {
    main_window(&window)?;
    state.list()
}

#[tauri::command(async)]
pub fn read_external_script_package(
    window: WebviewWindow,
    state: State<'_, ExternalOpenFiles>,
    id: String,
) -> Result<packages::ScriptPackageCandidate, FileError> {
    main_window(&window)?;
    let path = state.path(&id, Kind::ScriptPackage)?;
    packages::read_external(&path)
}

#[tauri::command(async)]
pub fn open_external_document(
    window: WebviewWindow,
    state: State<'_, ExternalOpenFiles>,
    files: State<'_, files::FileSessions>,
    recent: State<'_, files::recent::RecentFiles>,
    id: String,
) -> Result<files::DocumentFile, FileError> {
    main_window(&window)?;
    open_document(&state, &files, &recent, &id)
}

fn open_document(
    queue: &ExternalOpenFiles,
    files: &files::FileSessions,
    recent: &files::recent::RecentFiles,
    id: &str,
) -> Result<files::DocumentFile, FileError> {
    let path = queue.path(id, Kind::Document)?;
    let (record, text) = files::storage::read_external_document(&path, None)?;
    let normalized = record.path.clone();
    let document = files::opened::register(files, record, text)?;
    files::history_commands::remember_recent(recent, &normalized);
    Ok(document)
}

#[tauri::command(async)]
pub fn open_external_workspace(
    window: WebviewWindow,
    state: State<'_, ExternalOpenFiles>,
    workspaces: State<'_, crate::workspace::WorkspaceSessions>,
    id: String,
) -> Result<crate::workspace::WorkspaceInfo, FileError> {
    main_window(&window)?;
    let path = state.path(&id, Kind::Directory)?;
    crate::workspace::open_directory(&workspaces, &window, &path)
}

#[tauri::command]
pub fn finish_external_file(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, ExternalOpenFiles>,
    id: String,
) -> Result<(), FileError> {
    main_window(&window)?;
    state.finish(&id)?;
    notify(&app);
    Ok(())
}
