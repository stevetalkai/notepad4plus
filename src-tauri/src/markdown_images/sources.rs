// Fixed main MarkdownHostedImageSourceStore: document path + hosted URL keep
// the local Markdown reference and source file used for "restore local
// source". Unlike the original `try?`, a damaged record file is kept as-is and
// reported instead of being treated as empty and overwritten.
use super::error;
use crate::{files::FileError, scripts::library::storage::DataFile};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SourceRecord {
    pub document_path: PathBuf,
    pub hosted_url: String,
    pub local_markdown_url: String,
    pub source_file_path: PathBuf,
    pub uploaded_at: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Stored {
    version: u32,
    records: Vec<SourceRecord>,
}

#[derive(Default)]
pub(super) struct SourceStore {
    path: Option<PathBuf>,
}

fn unavailable() -> FileError {
    error("markdownHostedSourceStore")
}

impl SourceStore {
    pub fn configure(&mut self, path: PathBuf) {
        self.path = Some(path);
    }

    fn load(&self) -> Result<(DataFile, Vec<SourceRecord>), FileError> {
        let path = self.path.as_ref().ok_or_else(unavailable)?;
        let (file, bytes) = DataFile::open(path).map_err(|_| unavailable())?;
        let records = match bytes {
            None => Vec::new(),
            Some(bytes) => {
                let stored: Stored = serde_json::from_slice(&bytes).map_err(|_| unavailable())?;
                if stored.version != 1 {
                    return Err(unavailable());
                }
                stored.records
            }
        };
        Ok((file, records))
    }

    pub fn record(
        &self,
        document: &Path,
        hosted_url: &str,
        local_markdown_url: &str,
        source_file: &Path,
    ) -> Result<(), FileError> {
        let (hosted_url, local_markdown_url) = (hosted_url.trim(), local_markdown_url.trim());
        if hosted_url.is_empty() || local_markdown_url.is_empty() {
            return Ok(());
        }
        let (mut file, mut records) = self.load()?;
        records.retain(|record| {
            !(record.document_path == document && record.hosted_url == hosted_url)
        });
        records.push(SourceRecord {
            document_path: document.into(),
            hosted_url: hosted_url.into(),
            local_markdown_url: local_markdown_url.into(),
            source_file_path: source_file.into(),
            uploaded_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        });
        let bytes = serde_json::to_vec_pretty(&Stored {
            version: 1,
            records,
        })
        .map_err(|_| unavailable())?;
        file.write(&bytes).map_err(|_| unavailable())
    }

    pub fn source(
        &self,
        document: &Path,
        hosted_url: &str,
    ) -> Result<Option<SourceRecord>, FileError> {
        let hosted_url = hosted_url.trim();
        Ok(self
            .load()?
            .1
            .into_iter()
            .rev()
            .find(|record| record.document_path == document && record.hosted_url == hosted_url))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_replace_the_same_document_url_and_damaged_files_are_kept() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("sources.json");
        let mut store = SourceStore::default();
        store.configure(path.clone());
        let document = root.path().join("a.md");
        store
            .record(
                &document,
                " https://h.test/1.png ",
                "img/a.png",
                &root.path().join("img/a.png"),
            )
            .unwrap();
        store
            .record(
                &document,
                "https://h.test/1.png",
                "img/b.png",
                &root.path().join("img/b.png"),
            )
            .unwrap();
        let found = store
            .source(&document, "https://h.test/1.png")
            .unwrap()
            .unwrap();
        assert_eq!(found.local_markdown_url, "img/b.png");
        assert!(store
            .source(&root.path().join("other.md"), "https://h.test/1.png")
            .unwrap()
            .is_none());
        std::fs::write(&path, b"{damaged").unwrap();
        assert_eq!(
            store.source(&document, "x").unwrap_err().code,
            "markdownHostedSourceStore"
        );
        assert!(store
            .record(&document, "https://h.test/2.png", "c.png", &document)
            .is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"{damaged");
    }
}
