//! Public, path-free adapter protocol; source: main XMLValidationBridge.swift.
use super::engine::{EngineMode, EngineResult};
use crate::files::FileError;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ContextRequest {
    pub model_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SessionRequest {
    pub session_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct StartRequest {
    pub session_id: String,
    pub request_id: String,
    pub mode: EngineMode,
    pub text: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RunRequest {
    pub session_id: String,
    pub run_id: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct XmlContext {
    pub model_id: String,
    pub session_id: String,
    pub mode: EngineMode,
    pub rule_name: Option<String>,
    pub restore_error: Option<String>,
    pub warning: Option<FileError>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionResponse {
    pub(crate) cancelled: bool,
    pub(crate) context: XmlContext,
    pub(crate) warning: Option<FileError>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ValidationPhase {
    Running,
    Completed,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ValidationStatus {
    pub session_id: String,
    pub run_id: String,
    pub request_id: String,
    pub phase: ValidationPhase,
    pub result: Option<EngineResult>,
}
