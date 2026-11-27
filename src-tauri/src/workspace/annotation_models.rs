use crate::files::FileError;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::PathBuf};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BookmarkLine {
    pub line: i64,
    pub preview_text: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct StoredMarker {
    pub line: i64,
    #[serde(rename = "styleID")]
    pub style_id: String,
    #[serde(rename = "previewText")]
    pub preview_text: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MarkerLine {
    pub line: i64,
    pub style_id: String,
    pub preview_text: String,
}

impl From<&StoredMarker> for MarkerLine {
    fn from(value: &StoredMarker) -> Self {
        Self {
            line: value.line,
            style_id: value.style_id.clone(),
            preview_text: value.preview_text.clone(),
        }
    }
}

impl From<MarkerLine> for StoredMarker {
    fn from(value: MarkerLine) -> Self {
        Self {
            line: value.line,
            style_id: value.style_id,
            preview_text: value.preview_text,
        }
    }
}

pub(super) trait AnnotationLine: Clone + Serialize {
    fn decode(value: serde_json::Value) -> Result<Self, FileError>;
    fn line(&self) -> i64;
    fn normalize(&mut self);
}

fn invalid(error: impl std::fmt::Display) -> FileError {
    FileError::new("workspaceAnnotationsRead", error.to_string())
}

impl AnnotationLine for BookmarkLine {
    fn decode(value: serde_json::Value) -> Result<Self, FileError> {
        serde_json::from_value(value).map_err(invalid)
    }
    fn line(&self) -> i64 {
        self.line
    }
    fn normalize(&mut self) {
        self.preview_text = self.preview_text.trim().to_owned();
    }
}

impl AnnotationLine for StoredMarker {
    fn decode(value: serde_json::Value) -> Result<Self, FileError> {
        if let Some(line) = value.as_i64() {
            return Ok(Self {
                line,
                style_id: "green".into(),
                preview_text: String::new(),
            });
        }
        serde_json::from_value(value).map_err(invalid)
    }
    fn line(&self) -> i64 {
        self.line
    }
    fn normalize(&mut self) {
        if !["green", "blue", "yellow", "red", "purple", "gray"].contains(&self.style_id.as_str()) {
            self.style_id = "green".into();
        }
        self.preview_text = self.preview_text.trim().to_owned();
    }
}

pub(super) fn normalized<T: AnnotationLine>(records: Vec<T>) -> Vec<T> {
    let mut lines = BTreeMap::new();
    for mut record in records {
        if record.line() < 1 {
            continue;
        }
        record.normalize();
        lines.insert(record.line(), record);
    }
    lines.into_values().collect()
}

#[derive(Clone)]
pub(super) struct AnnotationBinding {
    pub path: PathBuf,
    pub document_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationWarning {
    pub kind: &'static str,
    pub code: &'static str,
    pub detail: String,
    pub pending_save: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationFile {
    pub record_id: String,
    pub document_id: Option<String>,
    pub version: Option<String>,
    pub path: String,
    pub name: String,
    pub relative_path: String,
    pub bookmarks: Vec<BookmarkLine>,
    pub markers: Vec<MarkerLine>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationSnapshot {
    pub workspace_id: String,
    pub root_path: String,
    pub revision: u64,
    pub files: Vec<AnnotationFile>,
    pub warnings: Vec<AnnotationWarning>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnnotationWriteRequest {
    pub workspace_id: String,
    pub revision: u64,
    pub record_id: String,
    pub document_id: String,
    pub version: String,
    pub bookmarks: Vec<BookmarkLine>,
    pub markers: Vec<MarkerLine>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnnotationClearRequest {
    pub workspace_id: String,
    pub revision: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnnotationOpenRequest {
    pub workspace_id: String,
    pub record_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnnotationReadRequest {
    pub workspace_id: String,
}
