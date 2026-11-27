// Export commands. Content always comes from the renderer's current text; the
// native side only chooses destinations and writes files.
use super::files;
use crate::{
    files::{FileError, FileSessions},
    markdown_preview::localized_label,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HtmlExportRequest {
    locale: String,
    title: String,
    html: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    cancelled: bool,
    /// The person declined a confirmation (shown as "operation canceled");
    /// closing a file panel is a silent cancel.
    declined: bool,
    file_name: String,
    directory: String,
}

impl ExportResult {
    pub fn cancelled() -> Self {
        Self {
            cancelled: true,
            declined: false,
            file_name: String::new(),
            directory: String::new(),
        }
    }
    pub fn declined() -> Self {
        Self {
            declined: true,
            ..Self::cancelled()
        }
    }
    pub fn written(path: &Path) -> Self {
        Self {
            cancelled: false,
            declined: false,
            file_name: path
                .file_name()
                .map(|value| value.to_string_lossy().into_owned())
                .unwrap_or_default(),
            directory: path
                .parent()
                .map(|value| value.to_string_lossy().into_owned())
                .unwrap_or_default(),
        }
    }
}

pub(crate) fn main_window(window: &WebviewWindow) -> Result<(), FileError> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(FileError::new("exportFailed", ""))
    }
}

pub(crate) fn document_path(files: &FileSessions, id: &str) -> Option<PathBuf> {
    let records = files.0.lock().ok()?;
    let record = records.get(id)?;
    record.require_safe_path().ok()?;
    Some(record.path.clone())
}

pub(crate) fn label(locale: &str, key: &str) -> String {
    localized_label(locale, key).unwrap_or_else(|_| key.to_string())
}

#[tauri::command(async)]
pub fn export_html(
    app: AppHandle,
    window: WebviewWindow,
    request: HtmlExportRequest,
) -> Result<ExportResult, FileError> {
    main_window(&window)?;
    let picked = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title(label(&request.locale, "app.export_as_html"))
        .set_file_name(files::suggested_name(&request.title, "html"))
        .add_filter("HTML", &["html"])
        .blocking_save_file();
    let Some(picked) = picked else {
        return Ok(ExportResult::cancelled());
    };
    let path = picked
        .into_path()
        .map_err(|error| FileError::new("exportFailed", error.to_string()))?;
    files::write_atomic(&path, request.html.as_bytes())?;
    Ok(ExportResult::written(&path))
}
