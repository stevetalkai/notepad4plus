// Fixed main exportActiveDocumentAsPDF (EditorViewModel.swift 6683-6705):
// save panel in the source folder, then the export page is rendered in a hidden
// window and printed to PDF by the platform engine.
use super::{
    commands::{document_path, label, main_window, ExportResult},
    files,
    platform::{self, PdfPage},
    render,
};
use crate::{
    files::{FileError, FileSessions},
    html_preview::HtmlPreviewState,
};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::oneshot;

// A4 at 96 CSS pixels per inch, like the original 794 x 1123 render view.
pub(crate) const PAGE_WIDTH: f64 = 794.0;
pub(crate) const PAGE_HEIGHT: f64 = 1123.0;

#[derive(Deserialize, Clone, Copy)]
#[serde(deny_unknown_fields)]
pub struct Margins {
    top: f64,
    right: f64,
    bottom: f64,
    left: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PdfExportRequest {
    document_id: Option<String>,
    locale: String,
    title: String,
    html: String,
    margins: Margins,
}

fn page(margins: Margins) -> Result<PdfPage, FileError> {
    let values = [margins.top, margins.right, margins.bottom, margins.left];
    if values
        .iter()
        .any(|value| !value.is_finite() || !(0.0..=144.0).contains(value))
    {
        return Err(FileError::new("exportFailed", "invalid page margins"));
    }
    Ok(PdfPage {
        top: margins.top,
        right: margins.right,
        bottom: margins.bottom,
        left: margins.left,
    })
}

/// The save panel without blocking an async worker.
pub(crate) async fn pick_save_file(
    app: &AppHandle,
    window: &WebviewWindow,
    title: String,
    file_name: String,
    filter: (&str, &str),
    directory: Option<&Path>,
) -> Result<Option<PathBuf>, FileError> {
    let mut dialog = app
        .dialog()
        .file()
        .set_parent(window)
        .set_title(title)
        .set_file_name(file_name)
        .add_filter(filter.0, &[filter.1]);
    if let Some(directory) = directory {
        dialog = dialog.set_directory(directory);
    }
    let (sender, receiver) = oneshot::channel();
    dialog.save_file(move |picked| {
        let _ = sender.send(picked);
    });
    let Some(picked) = receiver.await.ok().flatten() else {
        return Ok(None);
    };
    picked
        .into_path()
        .map(Some)
        .map_err(|error| FileError::new("exportFailed", error.to_string()))
}

/// Serves `html` (and the document folder's images) to a render window.
pub(crate) struct RenderSource<'a> {
    previews: &'a HtmlPreviewState,
    id: String,
    pub url: String,
}

impl<'a> RenderSource<'a> {
    pub(crate) fn new(
        previews: &'a HtmlPreviewState,
        document: Option<PathBuf>,
        html: String,
    ) -> Result<Self, FileError> {
        let (id, url) = previews.open(document)?;
        let source = Self { previews, id, url };
        previews.update(&source.id, html)?;
        Ok(source)
    }
}

impl Drop for RenderSource<'_> {
    fn drop(&mut self) {
        self.previews.close(&self.id);
    }
}

#[tauri::command]
pub async fn export_pdf(
    app: AppHandle,
    window: WebviewWindow,
    files: State<'_, FileSessions>,
    previews: State<'_, HtmlPreviewState>,
    request: PdfExportRequest,
) -> Result<ExportResult, FileError> {
    main_window(&window)?;
    let page = page(request.margins)?;
    let source = request
        .document_id
        .as_deref()
        .and_then(|id| document_path(&files, id));
    let Some(destination) = pick_save_file(
        &app,
        &window,
        label(&request.locale, "app.export_as_pdf"),
        files::suggested_name(&request.title, "pdf"),
        ("PDF", "pdf"),
        source.as_deref().and_then(Path::parent),
    )
    .await?
    else {
        return Ok(ExportResult::cancelled());
    };
    let html = super::decorate_page(&app, request.html, super::watermark::enforce_pdf);
    let render_source = RenderSource::new(&previews, source, html)?;
    let view = render::open(&app, &render_source.url, PAGE_WIDTH, PAGE_HEIGHT).await?;
    render::wait_until_ready(&view.0).await;
    let bytes = platform::print_pdf(&view.0, page).await?;
    drop(view);
    if bytes.is_empty() {
        return Err(FileError::new(
            "exportFailed",
            "Markdown PDF content is empty",
        ));
    }
    files::write_atomic(&destination, &bytes)?;
    Ok(ExportResult::written(&destination))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_margins_must_be_finite_points_up_to_two_inches() {
        let margins = |value| Margins {
            top: value,
            right: 1.0,
            bottom: 1.0,
            left: 1.0,
        };
        assert!(page(margins(36.0)).is_ok());
        assert!(page(margins(144.0)).is_ok());
        for value in [-1.0, 145.0, f64::NAN, f64::INFINITY] {
            assert_eq!(page(margins(value)).unwrap_err().code, "exportFailed");
        }
    }
}
