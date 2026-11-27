// Platform engines behind the hidden render window. Windows and Linux print
// with the web engine's own paginator (selectable text, CSS print rules);
// macOS is a development host only and captures one continuous page.
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;

use crate::files::FileError;
use tauri::WebviewWindow;
use tokio::sync::oneshot;

/// A4 paper; margins in PostScript points (the macOS capture has no pages).
#[cfg_attr(target_os = "macos", allow(dead_code))]
#[derive(Clone, Copy, Debug)]
pub(crate) struct PdfPage {
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub left: f64,
}

#[cfg(windows)]
pub(crate) const A4_WIDTH_INCHES: f64 = 8.27;
#[cfg(windows)]
pub(crate) const A4_HEIGHT_INCHES: f64 = 11.69;

pub(crate) fn failed(detail: impl Into<String>) -> FileError {
    FileError::new("exportFailed", detail)
}

/// Runs `start` on the window's main thread; it reports once through `done`.
pub(crate) async fn on_webview<T: Send + 'static>(
    window: &WebviewWindow,
    start: impl FnOnce(tauri::webview::PlatformWebview, oneshot::Sender<Result<T, String>>)
        + Send
        + 'static,
) -> Result<T, FileError> {
    let (sender, receiver) = oneshot::channel();
    window
        .with_webview(move |webview| start(webview, sender))
        .map_err(|error| failed(error.to_string()))?;
    tokio::time::timeout(std::time::Duration::from_secs(120), receiver)
        .await
        .map_err(|_| failed("the export engine did not finish"))?
        .map_err(|_| failed("the export engine stopped"))?
        .map_err(failed)
}

pub(crate) async fn print_pdf(window: &WebviewWindow, page: PdfPage) -> Result<Vec<u8>, FileError> {
    #[cfg(windows)]
    return windows::print_pdf(window, page).await;
    #[cfg(target_os = "linux")]
    return linux::print_pdf(window, page).await;
    #[cfg(target_os = "macos")]
    return macos::print_pdf(window, page).await;
}

/// PNG of the document's top `width` x `height` CSS pixels at scale 1.
pub(crate) async fn snapshot_png(
    window: &WebviewWindow,
    width: u32,
    height: u32,
) -> Result<Vec<u8>, FileError> {
    #[cfg(windows)]
    return windows::snapshot_png(window, width, height).await;
    #[cfg(target_os = "linux")]
    return linux::snapshot_png(window, width, height).await;
    #[cfg(target_os = "macos")]
    return macos::snapshot_png(window, width, height).await;
}
