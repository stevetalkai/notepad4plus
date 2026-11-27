mod filename;
mod format;
mod localization;
mod models;
mod storage;

use crate::{files::FileError, scripts::library::ScriptLibrary};
pub use models::{
    ScriptPackageCandidate, ScriptPackageExportRequest, ScriptPackageExported,
    ScriptPackagePickRequest,
};
use std::time::SystemTime;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

pub(crate) const MAX_SHARE_BYTES: usize = format::MAX_PACKAGE_BYTES;
pub(crate) fn share_data(
    plugin: &crate::scripts::library::StoredPlugin,
    now: SystemTime,
) -> Result<(String, Vec<u8>), FileError> {
    Ok((
        filename::suggested_name(&plugin.name),
        format::encode(plugin, now)?,
    ))
}

fn main_window(label: &str) -> Result<(), FileError> {
    if label == "main" {
        Ok(())
    } else {
        Err(FileError::new(
            "scriptPackageUnavailable",
            "main window required",
        ))
    }
}

/// External packages use precisely the picker package's safe reader and format.
pub(crate) fn read_external(path: &std::path::Path) -> Result<ScriptPackageCandidate, FileError> {
    // Fixed main WorkflowTemplateStore recognizes both automation suffixes.
    // The Windows/Linux rebuild accepts ordinary scripts only, even if a
    // pipeline-suffixed file disguises itself with a script JSON payload.
    if path
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| value.eq_ignore_ascii_case("npppipeline"))
    {
        return Err(FileError::new(
            "scriptPackageUnsupported",
            "ordinary script package required",
        ));
    }
    storage::read_chosen(Some(path))?
        .ok_or_else(|| FileError::new("scriptPackageRead", "external package missing"))
}

#[tauri::command(async)]
pub fn pick_script_package(
    app: AppHandle,
    window: WebviewWindow,
    request: ScriptPackagePickRequest,
) -> Result<Option<ScriptPackageCandidate>, FileError> {
    main_window(window.label())?;
    let (title, filter) = localization::labels(&request.locale, "app.import_script")?;
    let parent = crate::scripts::window::presentation_parent(&window);
    let path = app
        .dialog()
        .file()
        .set_parent(&parent)
        .set_title(title)
        .add_filter(filter, &["nppscript"])
        .blocking_pick_file()
        .map(|file| {
            file.into_path()
                .map_err(|error| FileError::new("scriptPackageRead", error.to_string()))
        })
        .transpose()?;
    storage::read_chosen(path.as_deref())
}

#[tauri::command(async)]
pub fn export_script_package(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, ScriptLibrary>,
    request: ScriptPackageExportRequest,
) -> Result<Option<ScriptPackageExported>, FileError> {
    main_window(window.label())?;
    let locale = localization::normalized_locale(&request.locale);
    let (title, filter) = localization::labels(locale, "app.export_file")?;
    let plugin = state.export_snapshot(&request.id, request.version.as_deref(), locale)?;
    let suggested = filename::suggested_name(&plugin.name);
    let bytes = format::encode(&plugin, SystemTime::now())?;
    // The owned snapshot is already captured. No library/file lock is held across dialog.
    let parent = crate::scripts::window::presentation_parent(&window);
    let path = app
        .dialog()
        .file()
        .set_parent(&parent)
        .set_title(title)
        .set_file_name(suggested)
        .add_filter(filter, &["nppscript"])
        .blocking_save_file()
        .map(|file| {
            file.into_path()
                .map_err(|error| FileError::new("scriptPackageWrite", error.to_string()))
        })
        .transpose()?;
    storage::write_chosen(path.as_deref(), &bytes)
}

#[cfg(test)]
mod format_tests;
#[cfg(test)]
mod snapshot_tests;
#[cfg(test)]
mod storage_tests;
