// Development builds only: NOTEPAD_EXPORT_SELFTEST=<folder> runs the native
// export pipeline once without any UI (render window, html-preview protocol,
// resource wait, platform PDF and snapshot), writes the results and quits.
use super::{long_image, pdf::RenderSource, platform, render};
use crate::html_preview::HtmlPreviewState;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const PAGE: &str = r#"<!doctype html><html><head><meta charset="utf-8"><title>self test</title>
<style>body{font:15px sans-serif;margin:0}main{padding:42px 54px}h1{font-size:2em}
.block{height:400px;border:1px solid #ccc;margin:12px 0;break-inside:avoid}</style></head>
<body><main><h1>Export self test</h1><p>中文 English 123</p><img src="img/photo.png" alt="photo">
<div class="block">1</div><div class="block">2</div><div class="block">3</div><div class="block">4</div>
<div class="markdown-export-watermark" style="position:fixed;inset:0;background:rgba(255,0,0,.08);pointer-events:none"></div></main></body></html>"#;

async fn run(app: &AppHandle, folder: &Path) -> Result<serde_json::Value, String> {
    let source = folder.join("source");
    std::fs::create_dir_all(source.join("img")).map_err(|error| error.to_string())?;
    image::RgbaImage::from_pixel(64, 48, image::Rgba([30, 120, 220, 255]))
        .save(source.join("img/photo.png"))
        .map_err(|error| error.to_string())?;
    let previews = app.state::<HtmlPreviewState>();
    let page = RenderSource::new(&previews, Some(source.join("note.md")), PAGE.into())
        .map_err(|error| error.code.to_string())?;
    let view = render::open(app, &page.url, 794.0, 1123.0)
        .await
        .map_err(|error| error.detail)?;
    render::wait_until_ready(&view.0).await;
    let image = render::evaluate(
        &view.0,
        "String(document.images[0].naturalWidth) + 'x' + document.images[0].naturalHeight",
    )
    .await
    .map_err(|error| error.detail)?;
    let height = render::evaluate(&view.0, "String(document.documentElement.scrollHeight)")
        .await
        .map_err(|error| error.detail)?;
    let pdf = platform::print_pdf(
        &view.0,
        platform::PdfPage {
            top: 36.0,
            right: 42.0,
            bottom: 36.0,
            left: 42.0,
        },
    )
    .await
    .map_err(|error| error.detail)?;
    std::fs::write(folder.join("self-test.pdf"), &pdf).map_err(|error| error.to_string())?;
    drop(view);

    let view = render::open(app, &page.url, f64::from(long_image::WIDTH), 600.0)
        .await
        .map_err(|error| error.detail)?;
    render::wait_until_ready(&view.0).await;
    let measured: f64 = render::evaluate(&view.0, long_image::HEIGHT_SCRIPT)
        .await
        .map_err(|error| error.detail)?
        .parse()
        .unwrap_or(0.0);
    let long_height = measured.ceil().max(600.0) as u32;
    render::evaluate(&view.0, &long_image::cover_script(long_height))
        .await
        .map_err(|error| error.detail)?;
    let cover = render::evaluate(&view.0, "(() => { const r = document.querySelector('.markdown-export-watermark').getBoundingClientRect(); \
return [r.top, r.height, window.scrollY, innerHeight, document.documentElement.scrollHeight].join(','); })()")
        .await
        .map_err(|error| error.detail)?;
    let png = platform::snapshot_png(&view.0, long_image::WIDTH, long_height)
        .await
        .map_err(|error| error.detail)?;
    std::fs::write(folder.join("self-test.png"), &png).map_err(|error| error.to_string())?;
    let decoded = image::load_from_memory(&png).map_err(|error| error.to_string())?;
    Ok(
        serde_json::json!({ "image": image, "height": height, "pdfBytes": pdf.len(),
        "pdfHeader": String::from_utf8_lossy(&pdf[..pdf.len().min(8)]),
        "longImage": format!("{}x{}", decoded.width(), decoded.height()), "cover": cover }),
    )
}

pub(crate) fn start(app: &AppHandle) {
    let Some(folder) = std::env::var_os("NOTEPAD_EXPORT_SELFTEST").map(PathBuf::from) else {
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = run(&app, &folder).await;
        let report = match &result {
            Ok(value) => serde_json::json!({ "ok": true, "result": value }),
            Err(error) => serde_json::json!({ "ok": false, "error": error }),
        };
        let _ = std::fs::write(folder.join("self-test.json"), report.to_string());
        app.exit(if result.is_ok() { 0 } else { 1 });
    });
}
