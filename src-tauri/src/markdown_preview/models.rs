use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrepareRequest {
    pub document_id: Option<String>,
    pub request_id: String,
    pub text: String,
    pub locale: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContextRequest {
    pub context_id: String,
    pub request_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AuthorizeRequest {
    pub context_id: String,
    pub request_id: String,
    pub locale: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetWarning {
    pub reference: String,
    pub code: &'static str,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetResponse {
    pub context_id: String,
    pub request_id: String,
    pub image_urls: BTreeMap<String, String>,
    pub image_sources: Vec<ImageSource>,
    pub base_url: Option<String>,
    pub warnings: Vec<AssetWarning>,
    pub authorization_needed: bool,
    pub cancelled: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageSource {
    pub reference: String,
    pub url: String,
    pub is_local: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageRequest {
    pub context_id: String,
    pub request_id: String,
    pub reference: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CopyImageRequest {
    pub context_id: String,
    pub request_id: String,
    pub reference: String,
    pub rendered_data_url: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyImageResponse {
    pub copied: bool,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevealImageResponse {
    pub mode: crate::workspace::ShowNodeMode,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalResourceRequest {
    pub document_id: String,
    pub request_id: String,
    pub references: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalResourceResponse {
    pub request_id: String,
    pub available: bool,
    pub results: Vec<LocalResourceResult>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalResourceResult {
    pub reference: String,
    pub status: Option<u16>,
    pub code: Option<&'static str>,
}
