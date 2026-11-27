// Explicit paste into a Markdown document only: an actual clipboard image is
// offered to the image editor before any text paste, like the original.
use super::{ClipboardError, NativeClipboard};
use image::RgbaImage;
use tauri::WebviewWindow;

fn read_error() -> ClipboardError {
    ClipboardError::new("clipboardRead", "could not read clipboard image")
}

#[cfg(not(target_os = "linux"))]
pub async fn read_image(
    _window: &WebviewWindow,
    state: &NativeClipboard,
) -> Result<Option<RgbaImage>, ClipboardError> {
    use clipboard_rs::{common::RustImage, Clipboard, ContentFormat};
    super::commands::with_context(state, |context| {
        if !context.has(ContentFormat::Image) {
            return Ok(None);
        }
        let image = context.get_image().map_err(|_| read_error())?;
        image.to_rgba8().map(Some).map_err(|_| read_error())
    })
}

#[cfg(target_os = "linux")]
pub async fn read_image(
    window: &WebviewWindow,
    state: &NativeClipboard,
) -> Result<Option<RgbaImage>, ClipboardError> {
    use gtk::{gdk, prelude::*, Clipboard};
    let lease = super::linux_data::OperationLease::acquire(state.0.clone())?;
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    let main_window = window.clone();
    window
        .run_on_main_thread(move || {
            let window = match main_window.gtk_window() {
                Ok(window) if window.is_active() && window.is_visible() => window,
                _ => {
                    let _ = sender.try_send(Err(ClipboardError::new(
                        "clipboardUnavailable",
                        "clipboard access requires the active main window",
                    )));
                    return;
                }
            };
            let display = gtk::prelude::WidgetExt::display(&window);
            Clipboard::for_display(&display, &gdk::SELECTION_CLIPBOARD).request_image(
                move |_, pixbuf| {
                    let _lease = lease;
                    let result = match pixbuf {
                        None => Ok(None),
                        Some(pixbuf) => pixbuf
                            .save_to_bufferv("png", &[])
                            .ok()
                            .and_then(|png| image::load_from_memory(&png).ok())
                            .map(|image| Some(image.into_rgba8()))
                            .ok_or_else(read_error),
                    };
                    let _ = sender.try_send(result);
                },
            );
        })
        .map_err(|_| read_error())?;
    receiver.recv().await.ok_or_else(read_error)?
}
