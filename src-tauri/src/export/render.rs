// A hidden window renders the export document for PDF and long images. It has
// no capability (no IPC) and loads the page through the sandboxed html-preview
// protocol, so local images resolve from the document's folder only.
use crate::files::FileError;
use std::{sync::Mutex, time::Duration};
use tauri::{
    webview::PageLoadEvent, AppHandle, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tokio::sync::oneshot;

pub(crate) const LABEL_PREFIX: &str = "export-render-";

fn failed(detail: impl Into<String>) -> FileError {
    FileError::new("exportFailed", detail)
}

pub(crate) fn is_render_label(label: &str) -> bool {
    label.starts_with(LABEL_PREFIX)
}

/// Closes the window when the export finishes, fails or is dropped.
pub(crate) struct RenderWindow(pub WebviewWindow);

impl Drop for RenderWindow {
    fn drop(&mut self) {
        let _ = self.0.destroy();
    }
}

/// Opens the page in a hidden window of the given CSS size and waits until it
/// finished loading.
pub(crate) async fn open(
    app: &AppHandle,
    url: &str,
    width: f64,
    height: f64,
) -> Result<RenderWindow, FileError> {
    let label = format!("{LABEL_PREFIX}{}", uuid::Uuid::new_v4().simple());
    let parsed = Url::parse(url).map_err(|error| failed(error.to_string()))?;
    let webview_url = if matches!(parsed.scheme(), "http" | "https") {
        WebviewUrl::External(parsed)
    } else {
        WebviewUrl::CustomProtocol(parsed)
    };
    let (sender, receiver) = oneshot::channel();
    let sender = Mutex::new(Some(sender));
    let window = WebviewWindowBuilder::new(app, &label, webview_url)
        .title("notePad++++")
        .inner_size(width, height)
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .on_page_load(move |_, payload| {
            if payload.event() == PageLoadEvent::Finished {
                if let Some(sender) = sender.lock().ok().and_then(|mut value| value.take()) {
                    let _ = sender.send(());
                }
            }
        })
        .build()
        .map_err(|error| failed(error.to_string()))?;
    let window = RenderWindow(window);
    match tokio::time::timeout(Duration::from_secs(30), receiver).await {
        Ok(Ok(())) => Ok(window),
        _ => Err(failed("the export page did not finish loading")),
    }
}

/// Runs a script whose value is a string and returns that string.
pub(crate) async fn evaluate(window: &WebviewWindow, script: &str) -> Result<String, FileError> {
    let (sender, receiver) = oneshot::channel();
    let sender = Mutex::new(Some(sender));
    window
        .eval_with_callback(script, move |result| {
            if let Some(sender) = sender.lock().ok().and_then(|mut value| value.take()) {
                let _ = sender.send(result);
            }
        })
        .map_err(|error| failed(error.to_string()))?;
    let raw = tokio::time::timeout(Duration::from_secs(10), receiver)
        .await
        .map_err(|_| failed("the export page did not respond"))?
        .map_err(|_| failed("the export page did not respond"))?;
    // Every platform serializes the value as JSON.
    Ok(serde_json::from_str::<String>(&raw).unwrap_or_default())
}

// Like fixed main MarkdownLongImageRenderer: wait for every image (load or
// error), document fonts and two animation frames.
const READY_SCRIPT: &str = r#"(() => {
  if (window.__notePadExportState) return window.__notePadExportState;
  window.__notePadExportState = 'pending';
  const images = [...document.images].map(image => image.complete ? null : new Promise(done => {
    image.addEventListener('load', done, { once: true });
    image.addEventListener('error', done, { once: true });
  }));
  const fonts = document.fonts ? document.fonts.ready.catch(() => null) : null;
  Promise.all([...images, fonts]).then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
    window.__notePadExportState = 'ready';
  })));
  return 'pending';
})()"#;

/// Polls every 100 ms for about five seconds; a slow page is still exported.
pub(crate) async fn wait_until_ready(window: &WebviewWindow) {
    for _ in 0..50 {
        if matches!(evaluate(window, READY_SCRIPT).await.as_deref(), Ok("ready")) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}
