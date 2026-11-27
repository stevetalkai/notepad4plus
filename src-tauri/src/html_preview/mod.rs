//! HTML preview resources, replacing fixed main LocalStaticFileServer's
//! preview directory. Each open preview gets an opaque context: the current
//! editor text is served at the document's own name and every other path is
//! read only from inside the document's folder. Responses carry a CSP sandbox,
//! so preview scripts never share the application's origin.
pub mod commands;
mod protocol;
#[cfg(test)]
mod tests;

use crate::files::FileError;
use cap_std::fs::Dir;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
};

pub use protocol::protocol_response;

pub(crate) const MAX_RESOURCE_BYTES: u64 = 64 * 1024 * 1024;

struct Context {
    root: Option<Arc<Dir>>,
    document_name: String,
    html: Arc<String>,
    revision: u64,
}

#[derive(Default)]
pub struct HtmlPreviewState(Mutex<HashMap<String, Context>>);

pub(crate) fn error(code: &'static str) -> FileError {
    FileError::new(code, "")
}

pub(crate) fn base_url() -> &'static str {
    #[cfg(windows)]
    {
        "http://html-preview.localhost"
    }
    #[cfg(not(windows))]
    {
        "html-preview://localhost"
    }
}

/// Percent-encodes one path segment for the preview URL.
pub(crate) fn encode_segment(segment: &str) -> String {
    segment
        .bytes()
        .map(|byte| {
            if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
                (byte as char).to_string()
            } else {
                format!("%{byte:02X}")
            }
        })
        .collect()
}

impl HtmlPreviewState {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, HashMap<String, Context>>, FileError> {
        self.0.lock().map_err(|_| error("htmlPreviewUnavailable"))
    }

    /// `document` is the saved file; an unsaved draft has no resource folder.
    pub(crate) fn open(&self, document: Option<PathBuf>) -> Result<(String, String), FileError> {
        let (root, document_name) = match &document {
            Some(path) => {
                let parent = path
                    .parent()
                    .ok_or_else(|| error("htmlPreviewUnavailable"))?;
                let name = path
                    .file_name()
                    .and_then(|value| value.to_str())
                    .ok_or_else(|| error("htmlPreviewUnavailable"))?
                    .to_string();
                let root = Dir::open_ambient_dir(parent, cap_std::ambient_authority())
                    .map_err(|_| error("htmlPreviewUnavailable"))?;
                (Some(Arc::new(root)), name)
            }
            None => (None, "index.html".to_string()),
        };
        let id = uuid::Uuid::new_v4().to_string();
        let url = format!("{}/{}/{}", base_url(), id, encode_segment(&document_name));
        self.lock()?.insert(
            id.clone(),
            Context {
                root,
                document_name,
                html: Arc::new(String::new()),
                revision: 0,
            },
        );
        Ok((id, url))
    }

    pub(crate) fn update(&self, id: &str, html: String) -> Result<u64, FileError> {
        let mut contexts = self.lock()?;
        let context = contexts
            .get_mut(id)
            .ok_or_else(|| error("htmlPreviewChanged"))?;
        context.html = Arc::new(html);
        context.revision += 1;
        Ok(context.revision)
    }

    pub(crate) fn close(&self, id: &str) {
        if let Ok(mut contexts) = self.0.lock() {
            contexts.remove(id);
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut contexts) = self.0.lock() {
            contexts.clear();
        }
    }

    fn snapshot(&self, id: &str) -> Option<(Option<Arc<Dir>>, String, Arc<String>)> {
        let contexts = self.0.lock().ok()?;
        let context = contexts.get(id)?;
        Some((
            context.root.clone(),
            context.document_name.clone(),
            context.html.clone(),
        ))
    }
}
