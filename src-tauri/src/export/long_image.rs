// Fixed main MarkdownLongImageRenderer (EditorViewModel.swift 74-301,
// 6707-6734): a 980 px wide render, at least 600 px tall, confirmation above
// 20,000 px, refused above 48,000 px, saved as PNG.
use super::{
    commands::{document_path, label, main_window, ExportResult},
    files,
    pdf::{pick_save_file, RenderSource},
    platform, render,
};
use crate::{
    files::{FileError, FileSessions},
    html_preview::HtmlPreviewState,
};
use serde::Deserialize;
use std::path::Path;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tokio::sync::oneshot;

pub(crate) const WIDTH: u32 = 980;
const MIN_HEIGHT: u32 = 600;
const CONFIRM_HEIGHT: u32 = 20_000;
pub(crate) const MAX_HEIGHT: u32 = 48_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LongImageExportRequest {
    document_id: Option<String>,
    locale: String,
    title: String,
    html: String,
}

pub(crate) const HEIGHT_SCRIPT: &str = "(() => { const b = document.body, h = document.documentElement; \
return String(Math.max(b ? b.scrollHeight : 0, b ? b.offsetHeight : 0, h.clientHeight, h.scrollHeight, h.offsetHeight)); })()";

/// The tiled watermark is fixed to the viewport; stretch it over the whole
/// image so every part of a tall capture carries it.
pub(crate) fn cover_script(height: u32) -> String {
    format!(
        "(() => {{ document.querySelectorAll('.markdown-export-watermark, .{}').forEach(mark => \
Object.assign(mark.style, {{ position: 'absolute', top: '0', left: '0', right: 'auto', bottom: 'auto', \
width: '100%', height: '{height}px' }})); window.scrollTo(0, 0); return 'ok'; }})()",
        super::watermark::TILE_CLASS
    )
}

/// Digits grouped like NumberFormatter's decimal style for the interface language.
pub(crate) fn grouped(value: u32, locale: &str) -> String {
    let separator = match locale {
        "de" | "es" | "it" | "pt-BR" => ".",
        "fr" => "\u{202F}",
        "ru" | "sv" => "\u{00A0}",
        _ => ",",
    };
    let digits = value.to_string();
    let mut output = String::new();
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            output.push_str(separator);
        }
        output.push(digit);
    }
    output
}

/// Ok(None) asks for confirmation; errors carry the original messages' codes.
fn checked_height(measured: f64) -> Result<(u32, bool), FileError> {
    if !measured.is_finite() || measured <= 1.0 {
        return Err(FileError::new("markdownLongImageEmpty", ""));
    }
    let height = measured.ceil() as u64;
    if height > u64::from(MAX_HEIGHT) {
        return Err(FileError::new(
            "markdownLongImageTooTall",
            height.to_string(),
        ));
    }
    let height = height as u32;
    Ok((height.max(MIN_HEIGHT), height > CONFIRM_HEIGHT))
}

async fn confirm_tall(app: &AppHandle, window: &WebviewWindow, locale: &str, height: u32) -> bool {
    let message = label(locale, "app.markdown_long_image_large_confirm_message")
        .replace("{height}", &grouped(height, locale))
        .replace("{limit}", &grouped(MAX_HEIGHT, locale));
    let (sender, receiver) = oneshot::channel();
    app.dialog()
        .message(message)
        .parent(window)
        .title(label(locale, "app.markdown_long_image_large_confirm_title"))
        .buttons(MessageDialogButtons::OkCancelCustom(
            label(locale, "app.export_continue"),
            label(locale, "app.cancel"),
        ))
        .show(move |confirmed| {
            let _ = sender.send(confirmed);
        });
    receiver.await.unwrap_or(false)
}

#[tauri::command]
pub async fn export_long_image(
    app: AppHandle,
    window: WebviewWindow,
    files: State<'_, FileSessions>,
    previews: State<'_, HtmlPreviewState>,
    request: LongImageExportRequest,
) -> Result<ExportResult, FileError> {
    main_window(&window)?;
    let source = request
        .document_id
        .as_deref()
        .and_then(|id| document_path(&files, id));
    let Some(destination) = pick_save_file(
        &app,
        &window,
        label(&request.locale, "app.export_as_long_image"),
        files::suggested_name(&request.title, "png"),
        ("PNG", "png"),
        source.as_deref().and_then(Path::parent),
    )
    .await?
    else {
        return Ok(ExportResult::cancelled());
    };
    let html = super::decorate_page(&app, request.html, super::watermark::enforce_long_image);
    let render_source = RenderSource::new(&previews, source, html)?;
    let view = render::open(
        &app,
        &render_source.url,
        f64::from(WIDTH),
        f64::from(MIN_HEIGHT),
    )
    .await?;
    render::wait_until_ready(&view.0).await;
    let measured = render::evaluate(&view.0, HEIGHT_SCRIPT).await?;
    let (height, needs_confirmation) = checked_height(measured.parse().unwrap_or(0.0))?;
    if needs_confirmation && !confirm_tall(&app, &window, &request.locale, height).await {
        return Ok(ExportResult::declined());
    }
    render::evaluate(&view.0, &cover_script(height)).await?;
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    let png = platform::snapshot_png(&view.0, WIDTH, height).await?;
    drop(view);
    if png.is_empty() {
        return Err(FileError::new("markdownLongImageEmpty", ""));
    }
    files::write_atomic(&destination, &png)?;
    if !destination.is_file() {
        return Err(FileError::new("markdownLongImageMissingOutput", ""));
    }
    Ok(ExportResult::written(&destination))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn heights_follow_the_original_minimum_confirmation_and_limit() {
        assert_eq!(
            checked_height(1.0).unwrap_err().code,
            "markdownLongImageEmpty"
        );
        assert_eq!(
            checked_height(f64::NAN).unwrap_err().code,
            "markdownLongImageEmpty"
        );
        assert_eq!(checked_height(240.2).unwrap(), (600, false));
        assert_eq!(checked_height(20_000.0).unwrap(), (20_000, false));
        assert_eq!(checked_height(20_000.4).unwrap(), (20_001, true));
        assert_eq!(checked_height(48_000.0).unwrap(), (48_000, true));
        let too_tall = checked_height(48_000.5).unwrap_err();
        assert_eq!(
            (too_tall.code, too_tall.detail.as_str()),
            ("markdownLongImageTooTall", "48001")
        );
    }

    #[test]
    fn grouped_numbers_follow_the_interface_language() {
        assert_eq!(grouped(48_000, "en"), "48,000");
        assert_eq!(grouped(1_234_567, "de"), "1.234.567");
        assert_eq!(grouped(980, "fr"), "980");
        assert_eq!(grouped(20_001, "sv"), "20\u{00A0}001");
    }
}
