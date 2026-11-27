// WebView2: Chromium DevTools protocol on the hidden render view.
// Page.printToPDF paginates with CSS print rules and writes a document outline
// from the headings; Page.captureScreenshot captures beyond the viewport.
use super::{failed, on_webview, PdfPage, A4_HEIGHT_INCHES, A4_WIDTH_INCHES};
use crate::files::FileError;
use base64::Engine;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::WebviewWindow;
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows_core::HSTRING;

async fn devtools(
    window: &WebviewWindow,
    method: &'static str,
    params: Value,
) -> Result<Value, FileError> {
    let raw = on_webview(window, move |webview, done| {
        let done = Arc::new(Mutex::new(Some(done)));
        let report = move |value: Result<String, String>| {
            if let Some(done) = done.lock().ok().and_then(|mut slot| slot.take()) {
                let _ = done.send(value);
            }
        };
        let handler_report = report.clone();
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
            move |status, json: String| {
                handler_report(status.map(|_| json).map_err(|error| error.message()));
                Ok(())
            },
        ));
        let call = unsafe {
            webview.controller().CoreWebView2().and_then(|core| {
                core.CallDevToolsProtocolMethod(
                    &HSTRING::from(method),
                    &HSTRING::from(params.to_string()),
                    &handler,
                )
            })
        };
        // A call that fails to start never reaches the handler.
        if let Err(error) = call {
            report(Err(error.message()));
        }
    })
    .await?;
    serde_json::from_str(&raw).map_err(|error| failed(error.to_string()))
}

fn decoded(result: &Value) -> Result<Vec<u8>, FileError> {
    let data = result["data"]
        .as_str()
        .ok_or_else(|| failed("empty export data"))?;
    base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|error| failed(error.to_string()))
}

pub(super) async fn print_pdf(window: &WebviewWindow, page: PdfPage) -> Result<Vec<u8>, FileError> {
    let inches = |points: f64| points / 72.0;
    let result = devtools(
        window,
        "Page.printToPDF",
        json!({
            "printBackground": true,
            "paperWidth": A4_WIDTH_INCHES,
            "paperHeight": A4_HEIGHT_INCHES,
            "marginTop": inches(page.top),
            "marginRight": inches(page.right),
            "marginBottom": inches(page.bottom),
            "marginLeft": inches(page.left),
            "preferCSSPageSize": false,
            "generateDocumentOutline": true,
            "generateTaggedPDF": true,
        }),
    )
    .await?;
    decoded(&result)
}

pub(super) async fn snapshot_png(
    window: &WebviewWindow,
    width: u32,
    height: u32,
) -> Result<Vec<u8>, FileError> {
    devtools(
        window,
        "Emulation.setDeviceMetricsOverride",
        json!({ "width": width, "height": height, "deviceScaleFactor": 1, "mobile": false }),
    )
    .await?;
    let result = devtools(
        window,
        "Page.captureScreenshot",
        json!({
            "format": "png",
            "captureBeyondViewport": true,
            "clip": { "x": 0, "y": 0, "width": width, "height": height, "scale": 1 },
        }),
    )
    .await?;
    decoded(&result)
}
