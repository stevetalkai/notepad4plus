use super::{engine::ScriptEngine, process_limits, protocol, transport};
use std::io;

/// This branch runs before Tauri initialization and never opens an application window.
pub fn entry() -> Option<i32> {
    let mut arguments = std::env::args_os().skip(1);
    if arguments.next().as_deref() != Some(std::ffi::OsStr::new("--script-worker")) {
        return None;
    }
    let id = arguments.next().and_then(|v| v.into_string().ok());
    let parent = arguments
        .next()
        .and_then(|v| v.into_string().ok())
        .and_then(|v| v.parse::<u32>().ok());
    let (Some(id), Some(parent)) = (id, parent) else {
        return Some(64);
    };
    if uuid::Uuid::parse_str(&id).is_err() || parent == 0 || arguments.next().is_some() {
        return Some(64);
    }
    Some(if execute(&id, parent).is_ok() { 0 } else { 65 })
}

fn execute(id: &str, parent: u32) -> Result<(), protocol::ScriptError> {
    process_limits::configure_worker(parent)?;
    let stdin = io::stdin();
    let mut input = stdin.lock();
    let stdout = io::stdout();
    let mut output = stdout.lock();
    let initialization: transport::Initialize =
        transport::read_frame(&mut input, transport::INIT_BYTES)?;
    if initialization.run_id != id {
        return Err(protocol::ScriptError::new(
            "scriptTransport",
            "脚本运行编号不一致。",
        ));
    }
    let engine = ScriptEngine::prepare(&initialization.default_locale)?;
    let ready = transport::WorkerMessage::Ready { run_id: id.into() };
    transport::write_frame(
        &mut output,
        &transport::encode(&ready, transport::INIT_BYTES)?,
    )?;
    let execution: transport::Execute =
        transport::read_frame(&mut input, protocol::MAX_REQUEST_BYTES)?;
    transport::require_eof(input)?;
    if execution.run_id != id || execution.request.default_locale != initialization.default_locale {
        return Err(protocol::ScriptError::new(
            "scriptTransport",
            "脚本运行编号或地区设置不一致。",
        ));
    }
    let result = protocol::prepare_request(execution.request)
        .and_then(|request| engine.evaluate(&request))
        .map_err(transport::bounded_error);
    let mut completed = transport::WorkerMessage::Completed {
        run_id: id.into(),
        result,
    };
    let bytes = match transport::response_bytes(&completed) {
        Ok(bytes) => bytes,
        Err(error) => {
            completed = transport::WorkerMessage::Completed {
                run_id: id.into(),
                result: Err(error),
            };
            transport::response_bytes(&completed)?
        }
    };
    transport::write_frame(output, &bytes)
}
