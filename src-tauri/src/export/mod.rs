//! Document export and printing (R12), from fixed main Sources/UI/Export,
//! Sources/Core/MarkdownExport and Sources/Core/Printing. The renderer
//! supplies the current text's export document; native code picks
//! destinations and writes files.
pub mod api;
pub mod commands;
pub(crate) mod files;
pub mod long_image;
pub mod pdf;
mod platform;
mod render;
#[cfg(debug_assertions)]
pub(crate) mod self_test;
mod watermark;

pub(crate) use render::is_render_label;
use tauri::{AppHandle, Manager};

fn decorate_page(app: &AppHandle, html: String, default: fn(String) -> String) -> String {
    let decorate = app
        .try_state::<api::ExportPageDecorator>()
        .map_or(default, |configured| configured.inner().0);
    decorate(html)
}
