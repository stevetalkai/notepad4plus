use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScriptPackagePickRequest {
    pub locale: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScriptPackageExportRequest {
    pub id: String,
    pub version: Option<String>,
    pub locale: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptPackageCandidate {
    pub file_name: String,
    pub name: String,
    pub summary: String,
    pub source: String,
    pub category_raw_value: String,
    pub schema_version: i64,
    pub exported_at: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptPackageExported {
    pub file_name: String,
}

// Declaration order matches main's pretty-printed, sorted-key JSON output.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ScriptPayload {
    pub category_raw_value: String,
    pub name: String,
    pub source: String,
    pub summary: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct IncomingPackage {
    pub schema_version: serde_json::Number,
    pub kind: String,
    pub exported_at: String,
    pub script: Option<ScriptPayload>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct OutgoingPackage {
    pub exported_at: String,
    pub kind: &'static str,
    pub schema_version: i64,
    pub script: ScriptPayload,
}
