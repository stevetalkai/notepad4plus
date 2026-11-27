use super::{
    engine::{self, EngineInput, EngineMode, EngineResult},
    process_limits,
    protocol::{self, ProtocolResult, WorkerMessage, WorkerRequest},
    resources::{DirectoryGrant, FileGrant, ResourceAccess},
    transport,
};
use std::{ffi::OsString, io};

/// Called before Tauri initialization; this branch never creates a window.
pub fn worker_entry() -> Option<i32> {
    let arguments = std::env::args_os().skip(1);
    match parse_arguments(arguments) {
        Ok(Some((id, parent))) => Some(if run_worker(&id, parent).is_ok() {
            0
        } else {
            65
        }),
        Ok(None) => None,
        Err(()) => Some(64),
    }
}

fn parse_arguments(
    mut arguments: impl Iterator<Item = OsString>,
) -> Result<Option<(String, u32)>, ()> {
    if arguments.next().as_deref() != Some(std::ffi::OsStr::new("--xml-worker")) {
        return Ok(None);
    }
    let id = arguments.next().and_then(|value| value.into_string().ok());
    let parent = arguments
        .next()
        .and_then(|value| value.into_string().ok())
        .and_then(|value| value.parse::<u32>().ok());
    let (Some(id), Some(parent)) = (id, parent) else {
        return Err(());
    };
    if uuid::Uuid::parse_str(&id).is_err()
        || parent == 0
        || parent == std::process::id()
        || arguments.next().is_some()
    {
        return Err(());
    }
    Ok(Some((id, parent)))
}

fn run_worker(id: &str, parent: u32) -> ProtocolResult<()> {
    process_limits::configure_worker(parent)?;
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let ready = WorkerMessage::Ready { run_id: id.into() };
    transport::write_frame(
        &mut output,
        &transport::encode(&ready, protocol::READY_BYTES, "worker_protocol")?,
    )?;
    let request: WorkerRequest =
        transport::read_frame(&mut input, protocol::MAX_REQUEST_BYTES, "too_large")?;
    transport::require_eof(input)?;
    protocol::validate_request(&request)?;
    if request.run_id != id {
        return Err("worker_protocol");
    }
    let result = evaluate(request);
    let message = WorkerMessage::Completed {
        run_id: id.into(),
        result,
    };
    let bytes = match transport::encode(&message, protocol::MAX_OUTPUT_BYTES, "too_many_errors") {
        Ok(bytes) => bytes,
        Err(code) => transport::encode(
            &WorkerMessage::Completed {
                run_id: id.into(),
                result: EngineResult::failure(code),
            },
            protocol::MAX_OUTPUT_BYTES,
            "too_many_errors",
        )?,
    };
    transport::write_frame(output, &bytes)
}

fn evaluate(request: WorkerRequest) -> EngineResult {
    let access = prepare_access(
        request.mode,
        request.rule,
        request.base,
        request.directories,
    );
    let mut access = match access {
        Ok(access) => access,
        Err(failure) => {
            let mut result = EngineResult::failure("read_failed");
            result.unreadable_resources.push(failure);
            return result;
        }
    };
    let document_uri = access.document_uri();
    let rule_uri = access.rule_uri();
    let result = engine::validate(
        &EngineInput {
            mode: request.mode,
            text: &request.text,
            document_uri: &document_uri,
            rule_uri: rule_uri.as_deref(),
        },
        &mut access,
    );
    match protocol::validate_result(&result) {
        Ok(()) => result,
        Err(code) => EngineResult::failure(code),
    }
}

fn prepare_access(
    mode: EngineMode,
    rule: Option<FileGrant>,
    base: Option<DirectoryGrant>,
    directories: Vec<DirectoryGrant>,
) -> Result<ResourceAccess, engine::ResourceFailure> {
    // Syntax must not fail because an old, unused grant was moved or deleted.
    if mode == EngineMode::Syntax {
        ResourceAccess::prepare(None, None, Vec::new())
    } else {
        ResourceAccess::prepare(rule, base, directories)
    }
}

#[cfg(test)]
#[path = "worker_tests.rs"]
mod tests;
