use super::processing::{CropRect, TargetSize};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocumentRequest {
    pub document_id: String,
    pub locale: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExistingImageRequest {
    pub document_id: String,
    pub reference: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClipboardImageRequest {
    pub document_id: String,
    pub saved: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionRequest {
    pub session_id: String,
    pub document_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveRequest {
    pub session_id: String,
    pub document_id: String,
    pub quarter_turns: u8,
    pub crop: Option<CropRect>,
    /// Present only for the Pro size-editing save.
    pub size: Option<TargetSize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DropRequest {
    pub drop_id: String,
    pub document_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditView {
    pub session_id: String,
    pub file_name: String,
    pub original_width: u32,
    pub original_height: u32,
    pub default_width: u32,
    pub default_height: u32,
    pub preview_data_url: String,
    pub replacing: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum PickResult {
    Cancelled,
    /// GIF or an image this platform cannot decode: inserted unchanged.
    Copy {
        session_id: String,
        file_name: String,
    },
    Edit(EditView),
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum ClipboardImageResult {
    None,
    Unsaved,
    Edit(EditView),
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InsertResult {
    pub markdown: String,
    pub count: usize,
    pub asset_directory_name: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum SaveResult {
    Inserted(InsertResult),
    Replaced { file_name: String },
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DroppedFiles {
    pub drop_id: String,
    pub count: usize,
    pub images: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HostedSourceRequest {
    pub document_id: String,
    pub hosted_url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSource {
    pub local_markdown_url: String,
}
