//! Markdown local images from fixed main MarkdownImageAssetImport,
//! MarkdownImageProcessing and the image edit sheet: insertion, paste, drop
//! and editing. Paths remain native.
pub mod api;
mod assets;
pub mod commands;
mod drops;
mod models;
mod processing;
mod sessions;
mod sources;

use crate::files::FileError;
use std::{path::PathBuf, sync::Mutex};
use tauri::{Emitter, Manager, Window};

#[derive(Default)]
pub struct MarkdownImageState {
    sessions: sessions::Sessions,
    drops: drops::Drops,
    sources: Mutex<sources::SourceStore>,
}

impl MarkdownImageState {
    /// The hosted image source records live in the application data folder.
    pub fn configure_sources(&self, path: PathBuf) {
        if let Ok(mut sources) = self.sources.lock() {
            sources.configure(path);
        }
    }

    fn sources(&self) -> Result<std::sync::MutexGuard<'_, sources::SourceStore>, FileError> {
        self.sources
            .lock()
            .map_err(|_| error("markdownHostedSourceStore"))
    }
}

fn error(code: &'static str) -> FileError {
    FileError::new(code, "")
}

/// A native drop on the main window. The renderer decides between inserting
/// images and opening files using only the drop id and classification.
pub fn receive_drop(window: &Window, paths: Vec<PathBuf>) {
    if window.label() != "main" {
        return;
    }
    if let Some(view) = window
        .try_state::<MarkdownImageState>()
        .and_then(|state| state.drops.receive(paths))
    {
        let _ = window.emit_to("main", "files-dropped", view);
    }
}
