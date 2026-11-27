// WebKitGTK: a dialog-free print operation to the "Print to File" backend
// writes the paginated PDF, and a full-document snapshot gives the long image.
use super::{failed, on_webview, PdfPage};
use crate::files::FileError;
use gtk::{PageSetup, PaperSize, PrintSettings, Unit};
use std::{cell::RefCell, rc::Rc};
use tauri::WebviewWindow;
use webkit2gtk::{PrintOperationExt, SnapshotOptions, SnapshotRegion, WebViewExt};

pub(super) async fn print_pdf(window: &WebviewWindow, page: PdfPage) -> Result<Vec<u8>, FileError> {
    let folder = tempfile::tempdir().map_err(|error| failed(error.to_string()))?;
    let output = folder.path().join("export.pdf");
    let target = output.clone();
    on_webview(window, move |webview, done| {
        let done = Rc::new(RefCell::new(Some(done)));
        let report = move |value: Result<(), String>| {
            if let Some(done) = done.borrow_mut().take() {
                let _ = done.send(value);
            }
        };
        let uri = match webkit2gtk::glib::filename_to_uri(&target, None) {
            Ok(uri) => uri,
            Err(error) => return report(Err(error.to_string())),
        };
        let settings = PrintSettings::new();
        settings.set_printer("Print to File");
        settings.set(&gtk::PRINT_SETTINGS_OUTPUT_FILE_FORMAT, Some("pdf"));
        settings.set(&gtk::PRINT_SETTINGS_OUTPUT_URI, Some(uri.as_str()));
        let setup = PageSetup::new();
        setup.set_paper_size(&PaperSize::new(Some(&gtk::PAPER_NAME_A4)));
        setup.set_top_margin(page.top, Unit::Points);
        setup.set_right_margin(page.right, Unit::Points);
        setup.set_bottom_margin(page.bottom, Unit::Points);
        setup.set_left_margin(page.left, Unit::Points);
        let operation = webkit2gtk::PrintOperation::new(&webview.inner());
        operation.set_print_settings(&settings);
        operation.set_page_setup(&setup);
        let finished = report.clone();
        operation.connect_finished(move |_| finished(Ok(())));
        operation.connect_failed(move |_, error| report(Err(error.to_string())));
        operation.print();
    })
    .await?;
    std::fs::read(&output).map_err(|error| failed(error.to_string()))
}

pub(super) async fn snapshot_png(
    window: &WebviewWindow,
    width: u32,
    height: u32,
) -> Result<Vec<u8>, FileError> {
    let rgba = on_webview(window, move |webview, done| {
        let view = webview.inner();
        view.snapshot(
            SnapshotRegion::FullDocument,
            SnapshotOptions::NONE,
            None::<&webkit2gtk::gio::Cancellable>,
            move |result| {
                let pixels = result
                    .map_err(|error| error.to_string())
                    .and_then(|surface| {
                        let mut image = gtk::cairo::ImageSurface::try_from(surface)
                            .map_err(|_| "unsupported snapshot surface".to_string())?;
                        rgba_pixels(&mut image)
                    });
                let _ = done.send(pixels);
            },
        );
    })
    .await?;
    let (source_width, source_height, pixels) = rgba;
    let captured = image::RgbaImage::from_raw(source_width, source_height, pixels)
        .ok_or_else(|| failed("snapshot size mismatch"))?;
    // HiDPI snapshots carry device pixels; the image is in CSS pixels.
    let scale = f64::from(source_width) / f64::from(width);
    let captured = if (scale - 1.0).abs() > 0.01 && source_width > 0 {
        let scaled_height = (f64::from(source_height) / scale).round().max(1.0) as u32;
        image::imageops::resize(
            &captured,
            width,
            scaled_height,
            image::imageops::FilterType::Triangle,
        )
    } else {
        captured
    };
    // A short page is padded with white to the 600 px minimum.
    let mut image = image::RgbaImage::from_pixel(width, height, image::Rgba([255, 255, 255, 255]));
    image::imageops::replace(&mut image, &captured, 0, 0);
    let mut png = Vec::new();
    image
        .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
        .map_err(|error| failed(error.to_string()))?;
    Ok(png)
}

/// The surface's ARGB32 pixels as opaque RGBA (the export page is opaque).
fn rgba_pixels(surface: &mut gtk::cairo::ImageSurface) -> Result<(u32, u32, Vec<u8>), String> {
    surface.flush();
    let stride = surface.stride() as usize;
    let (width, height) = (surface.width() as u32, surface.height() as u32);
    let data = surface.data().map_err(|error| error.to_string())?;
    let mut output = vec![255u8; (width * height * 4) as usize];
    for y in 0..height {
        for x in 0..width {
            let at = y as usize * stride + x as usize * 4;
            // Native-endian 0xAARRGGBB.
            let pixel = u32::from_ne_bytes([data[at], data[at + 1], data[at + 2], data[at + 3]]);
            let to = ((y * width + x) * 4) as usize;
            output[to] = (pixel >> 16) as u8;
            output[to + 1] = (pixel >> 8) as u8;
            output[to + 2] = pixel as u8;
        }
    }
    Ok((width, height, output))
}
