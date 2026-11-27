//! Full XML/DTD/XSD validation using the pinned libxml2 2.15.4 C bridge.
//! Source behavior: fixed main de52d696, Sources/Core/XML/XMLValidationService.swift.
//! Call only in the dedicated XML worker: libxml's allocator is process global.
mod encoding;
mod ffi;
mod runtime;

use serde::{Deserialize, Serialize};
use std::io::Read;

pub(crate) const MAX_DOCUMENT_BYTES: usize = 16 * 1024 * 1024;
pub(crate) const MAX_RULE_BYTES: usize = 5 * 1024 * 1024;
pub(crate) const MAX_DIAGNOSTIC_BYTES: usize = 256 * 1024;
pub(crate) const MAX_ISSUES: usize = 100;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EngineMode {
    Syntax,
    DeclaredDTD,
    Xsd,
    Dtd,
}

pub(crate) struct EngineInput<'a> {
    pub mode: EngineMode,
    pub text: &'a str,
    pub document_uri: &'a str,
    pub rule_uri: Option<&'a str>,
}

#[derive(Clone, Debug)]
// Preserve the C loader callback context. Permission uses the resource URL;
// public identifiers, type and parser flags do not expand file authorization.
#[allow(dead_code)]
pub(crate) struct ResourceRequest {
    pub url: String,
    pub public_id: Option<String>,
    pub resource_type: i32,
    pub flags: i32,
}

pub(crate) struct LoadedResource {
    pub reader: Box<dyn Read>,
    pub final_uri: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResourceFailure {
    pub url: String,
    pub code: String,
}

pub(crate) trait ResourceLoader {
    fn load(&mut self, request: ResourceRequest) -> Result<LoadedResource, ResourceFailure>;
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EngineIssue {
    pub line: u32,
    pub column: u32,
    pub message: String,
    pub file: String,
    pub is_document: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EngineResult {
    pub valid: bool,
    pub issues: Vec<EngineIssue>,
    pub error_code: Option<String>,
    pub unreadable_resources: Vec<ResourceFailure>,
}

impl EngineResult {
    pub(crate) fn failure(code: impl Into<String>) -> Self {
        Self {
            valid: false,
            issues: Vec::new(),
            error_code: Some(code.into()),
            unreadable_resources: Vec::new(),
        }
    }
}

pub(crate) fn validate(input: &EngineInput<'_>, loader: &mut dyn ResourceLoader) -> EngineResult {
    runtime::validate(input, loader)
}

#[cfg(test)]
mod tests;
