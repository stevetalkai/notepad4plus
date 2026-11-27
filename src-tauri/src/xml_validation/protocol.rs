//! Private parent/worker protocol for XML validation; never a frontend request.
//! Source: fixed main de52d696, Sources/Core/XML/XMLValidationService.swift.

use super::{
    engine::{EngineResult, MAX_DOCUMENT_BYTES, MAX_ISSUES},
    resources::{DirectoryGrant, FileGrant},
};
use serde::{Deserialize, Serialize};

pub(crate) use super::engine::EngineMode;
pub(crate) const MAX_INPUT_BYTES: usize = MAX_DOCUMENT_BYTES;
// A 16 MiB text consisting of controls can require 96 MiB of JSON escapes.
// This framing allowance is not a size restriction on referenced resources.
pub(crate) const MAX_REQUEST_BYTES: usize = 128 * 1024 * 1024;
pub(crate) const MAX_OUTPUT_BYTES: usize = 256 * 1024;
pub(super) const READY_BYTES: usize = 4096;
pub(super) type ProtocolResult<T> = Result<T, &'static str>;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct WorkerRequest {
    pub run_id: String,
    pub text: String,
    pub mode: EngineMode,
    pub rule: Option<FileGrant>,
    pub base: Option<DirectoryGrant>,
    pub directories: Vec<DirectoryGrant>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum WorkerMessage {
    Ready {
        #[serde(rename = "runId")]
        run_id: String,
    },
    Completed {
        #[serde(rename = "runId")]
        run_id: String,
        result: EngineResult,
    },
}

pub(super) fn validate_request(request: &WorkerRequest) -> ProtocolResult<()> {
    if uuid::Uuid::parse_str(&request.run_id).is_err() {
        return Err("worker_protocol");
    }
    if request.text.len() > MAX_INPUT_BYTES {
        return Err("too_large");
    }
    Ok(())
}

pub(super) fn validate_result(result: &EngineResult) -> ProtocolResult<()> {
    if result.issues.len() > MAX_ISSUES {
        return Err("too_many_errors");
    }
    Ok(())
}

#[cfg(test)]
#[path = "protocol_tests.rs"]
mod tests;
