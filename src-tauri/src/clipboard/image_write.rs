// Explicit Markdown preview image copy. Callers pass decoded pixels only, never
// a path or URL, so the clipboard receives the actual image like the original.
use super::{ClipboardError, NativeClipboard};
use image::RgbaImage;
use tauri::WebviewWindow;

fn write_error() -> ClipboardError {
    ClipboardError::new("clipboardWrite", "could not write clipboard image")
}

#[cfg(not(target_os = "linux"))]
pub async fn write_image(
    _window: &WebviewWindow,
    state: &NativeClipboard,
    image: RgbaImage,
) -> Result<(), ClipboardError> {
    use clipboard_rs::{common::RustImage, Clipboard, RustImageData};
    let data = RustImageData::from_dynamic_image(image::DynamicImage::ImageRgba8(image));
    super::commands::with_context(state, |context| {
        context.set_image(data).map_err(|_| write_error())
    })
}

// GTK keeps the pixbuf as the selection owner while the application runs.
#[cfg(target_os = "linux")]
pub async fn write_image(
    window: &WebviewWindow,
    state: &NativeClipboard,
    image: RgbaImage,
) -> Result<(), ClipboardError> {
    use gtk::{gdk, gdk_pixbuf, glib, prelude::*, Clipboard};
    let lease = super::linux_data::OperationLease::acquire(state.0.clone())?;
    let (width, height) = image.dimensions();
    let (width, height, stride) = (
        i32::try_from(width).map_err(|_| write_error())?,
        i32::try_from(height).map_err(|_| write_error())?,
        i32::try_from(u64::from(width) * 4).map_err(|_| write_error())?,
    );
    let bytes = glib::Bytes::from_owned(image.into_raw());
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    let main_window = window.clone();
    window
        .run_on_main_thread(move || {
            let _lease = lease;
            let result = (|| {
                let window = main_window.gtk_window().map_err(|_| write_error())?;
                if !window.is_active() || !window.is_visible() {
                    return Err(ClipboardError::new(
                        "clipboardUnavailable",
                        "clipboard access requires the active main window",
                    ));
                }
                let pixbuf = gdk_pixbuf::Pixbuf::from_bytes(
                    &bytes,
                    gdk_pixbuf::Colorspace::Rgb,
                    true,
                    8,
                    width,
                    height,
                    stride,
                );
                let display = gtk::prelude::WidgetExt::display(&window);
                Clipboard::for_display(&display, &gdk::SELECTION_CLIPBOARD).set_image(&pixbuf);
                Ok(())
            })();
            let _ = sender.try_send(result);
        })
        .map_err(|_| write_error())?;
    receiver.recv().await.ok_or_else(write_error)?
}
