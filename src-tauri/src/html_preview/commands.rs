use super::{error, HtmlPreviewState};
use crate::files::{FileError, FileSessions};
use serde::{Deserialize, Serialize};
use tauri::{State, WebviewWindow};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenRequest {
    /// The saved document whose folder holds the page's resources; drafts omit it.
    document_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateRequest {
    context_id: String,
    html: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CloseRequest {
    context_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedPreview {
    context_id: String,
    url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatedPreview {
    revision: u64,
}

fn main_window(window: &WebviewWindow) -> Result<(), FileError> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(error("htmlPreviewUnavailable"))
    }
}

#[tauri::command(async)]
pub fn open_html_preview(
    window: WebviewWindow,
    state: State<'_, HtmlPreviewState>,
    files: State<'_, FileSessions>,
    request: OpenRequest,
) -> Result<OpenedPreview, FileError> {
    main_window(&window)?;
    let document = match request.document_id.as_deref() {
        None => None,
        Some(id) => {
            let records = files
                .0
                .lock()
                .map_err(|_| error("htmlPreviewUnavailable"))?;
            let record = records.get(id).ok_or_else(|| error("htmlPreviewChanged"))?;
            record.require_safe_path()?;
            Some(record.path.clone())
        }
    };
    let (context_id, url) = state.open(document)?;
    Ok(OpenedPreview { context_id, url })
}

#[tauri::command(async)]
pub fn update_html_preview(
    window: WebviewWindow,
    state: State<'_, HtmlPreviewState>,
    request: UpdateRequest,
) -> Result<UpdatedPreview, FileError> {
    main_window(&window)?;
    Ok(UpdatedPreview {
        revision: state.update(&request.context_id, request.html)?,
    })
}

#[tauri::command]
pub fn close_html_preview(
    window: WebviewWindow,
    state: State<'_, HtmlPreviewState>,
    request: CloseRequest,
) -> Result<(), FileError> {
    main_window(&window)?;
    state.close(&request.context_id);
    Ok(())
}
