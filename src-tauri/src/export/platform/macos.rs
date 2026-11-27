// macOS is only a development host for this rebuild. WKWebView has no public
// paginating print-to-file call, so the PDF is one continuous page of the
// whole document; the snapshot is the visible (resized) view.
use super::{failed, on_webview, PdfPage};
use crate::files::FileError;
use block2::RcBlock;
use objc2_app_kit::NSImage;
use objc2_foundation::{NSData, NSError};
use objc2_web_kit::WKWebView;
use std::cell::RefCell;
use tauri::WebviewWindow;
use tokio::sync::oneshot;

type Reply = RefCell<Option<oneshot::Sender<Result<Vec<u8>, String>>>>;

fn reply(slot: &Reply, value: Result<Vec<u8>, String>) {
    if let Some(done) = slot.borrow_mut().take() {
        let _ = done.send(value);
    }
}

fn error_text(error: *mut NSError) -> String {
    unsafe { error.as_ref() }
        .map(|error| error.localizedDescription().to_string())
        .unwrap_or_else(|| "WebKit returned no data".into())
}

pub(super) async fn print_pdf(
    window: &WebviewWindow,
    _page: PdfPage,
) -> Result<Vec<u8>, FileError> {
    on_webview(window, |webview, done| {
        let slot: Reply = RefCell::new(Some(done));
        let handler = RcBlock::new(move |data: *mut NSData, error: *mut NSError| {
            let value = match unsafe { data.as_ref() } {
                Some(data) => Ok(data.to_vec()),
                None => Err(error_text(error)),
            };
            reply(&slot, value);
        });
        unsafe {
            let view = &*(webview.inner() as *const WKWebView);
            view.createPDFWithConfiguration_completionHandler(None, &handler);
        }
    })
    .await
}

pub(super) async fn snapshot_png(
    window: &WebviewWindow,
    width: u32,
    height: u32,
) -> Result<Vec<u8>, FileError> {
    // Like the original, the view itself becomes the full image size. The
    // hidden window's title bar is part of its size here, so measure the view.
    let resize = |extra: f64| {
        window
            .set_size(tauri::LogicalSize::new(
                f64::from(width),
                f64::from(height) + extra,
            ))
            .map_err(|error| failed(error.to_string()))
    };
    resize(0.0)?;
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    let inner: f64 = super::super::render::evaluate(window, "String(innerHeight)")
        .await?
        .parse()
        .unwrap_or(f64::from(height));
    if inner < f64::from(height) {
        resize(f64::from(height) - inner)?;
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    }
    let tiff = on_webview(window, |webview, done| {
        let slot: Reply = RefCell::new(Some(done));
        let handler = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
            let value = match unsafe { image.as_ref() }.and_then(|image| image.TIFFRepresentation())
            {
                Some(data) => Ok(data.to_vec()),
                None => Err(error_text(error)),
            };
            reply(&slot, value);
        });
        unsafe {
            let view = &*(webview.inner() as *const WKWebView);
            view.takeSnapshotWithConfiguration_completionHandler(None, &handler);
        }
    })
    .await?;
    let image = image::load_from_memory_with_format(&tiff, image::ImageFormat::Tiff)
        .map_err(|error| failed(error.to_string()))?;
    // Retina snapshots carry two device pixels per CSS pixel.
    let image = if image.width() != width || image.height() != height {
        image.resize_exact(width, height, image::imageops::FilterType::Triangle)
    } else {
        image
    };
    let mut png = Vec::new();
    image
        .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
        .map_err(|error| failed(error.to_string()))?;
    Ok(png)
}
