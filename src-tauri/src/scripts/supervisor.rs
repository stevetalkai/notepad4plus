use super::{
    manager::{OwnedProcess, Record, RunState, CANCELLED, FAILED, OPEN, TIMED_OUT},
    process_limits,
    protocol::*,
    transport,
};
use std::{
    io::Read,
    path::Path,
    process::{Command, Stdio},
    sync::{atomic::Ordering, mpsc, Arc},
    thread,
    time::{Duration, Instant},
};

const STARTUP_TIMEOUT: Duration = Duration::from_secs(5);
const EXECUTION_TIMEOUT: Duration = Duration::from_millis(800);
const STDERR_BYTES: usize = 16 * 1024;

enum Event {
    Ready,
    Result(Result<ScriptResult, ScriptError>),
    WriterDone,
    StderrDone,
    Failed(ScriptError),
}

pub(super) fn execute(
    executable: &Path,
    record: &Arc<Record>,
    initialize: Vec<u8>,
    input: Vec<u8>,
) -> Result<ScriptResult, ScriptError> {
    let startup = Instant::now();
    if record.reason.load(Ordering::SeqCst) != OPEN {
        return Err(cancelled());
    }
    let mut command = Command::new(executable);
    command
        .arg("--script-worker")
        .arg(&record.id)
        .arg(std::process::id().to_string())
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(parent) = executable.parent() {
        command.current_dir(parent);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW, explicit redirected pipes.
        if let Some(system_root) = std::env::var_os("SystemRoot") {
            command.env("SystemRoot", system_root);
        }
    }
    let child = command
        .spawn()
        .map_err(|_| ScriptError::new("scriptProcess", "无法启动脚本子进程。"))?;
    let mut process = OwnedProcess {
        child,
        guard: None,
        threads: Vec::new(),
        record: Arc::clone(record),
    };
    process.guard = Some(process_limits::attach(&process.child)?);
    let mut stdin = process.child.stdin.take().ok_or_else(transport_error)?;
    let stdout = process.child.stdout.take().ok_or_else(transport_error)?;
    let stderr = process.child.stderr.take().ok_or_else(transport_error)?;
    let (events_tx, events) = mpsc::channel();
    let (permit, permission) = mpsc::sync_channel(1);
    let reader_events = events_tx.clone();
    let id = record.id.clone();
    process.threads.push(thread::spawn(move || {
        let result = read_response(stdout, &id, &reader_events);
        let event = match result {
            Ok(result) => Event::Result(result),
            Err(error) => Event::Failed(error),
        };
        let _ = reader_events.send(event);
    }));
    let writer_events = events_tx.clone();
    process.threads.push(thread::spawn(move || {
        let result = transport::write_frame(&mut stdin, &initialize).and_then(|()| {
            permission.recv().map_err(|_| cancelled())?;
            transport::write_frame(&mut stdin, &input)
        });
        drop(stdin); // EOF is required before the child runs user code.
        let event = match result {
            Ok(()) => Event::WriterDone,
            Err(error) => Event::Failed(error),
        };
        let _ = writer_events.send(event);
    }));
    process.threads.push(thread::spawn(move || {
        let event = match collect_stderr(stderr) {
            Ok(()) => Event::StderrDone,
            Err(error) => Event::Failed(error),
        };
        let _ = events_tx.send(event);
    }));

    let mut started: Option<Instant> = None;
    let mut result = None;
    let mut writer_done = false;
    let mut stderr_done = false;
    let mut exit = None;
    let mut failure = None;
    loop {
        // Check cancellation and time before accepting any newly received result.
        if record.reason.load(Ordering::SeqCst) == CANCELLED {
            break;
        }
        let timeout = match started {
            Some(time) => time.elapsed() >= EXECUTION_TIMEOUT,
            None => startup.elapsed() >= STARTUP_TIMEOUT,
        };
        if timeout {
            record.reserve(TIMED_OUT);
            record.mark_stop();
            failure = Some(if started.is_some() {
                ScriptError::new("scriptTimeout", "脚本执行超过 800 毫秒，已请求停止。")
            } else {
                ScriptError::new(
                    "scriptStartupTimeout",
                    "脚本子进程在 5 秒内未完成启动，已请求停止。",
                )
            });
            break;
        }
        match process.child.try_wait() {
            Ok(Some(status)) => exit = Some(status),
            Ok(None) => {}
            Err(_) => {
                failure = Some(ScriptError::new(
                    "scriptProcess",
                    "无法确认脚本子进程状态。",
                ));
                break;
            }
        }
        if let Some(status) = exit {
            if !status.success() {
                failure = Some(ScriptError::new("scriptProcess", "脚本子进程异常退出。"));
                break;
            }
        }
        if exit.is_some() && writer_done && stderr_done {
            if let Some(result) = result.take() {
                // Join/reap before resolving the terminal race, including cleanup time.
                drop(permit);
                drop(process);
                let deadline = started.ok_or_else(transport_error)? + EXECUTION_TIMEOUT;
                record.accept_success(deadline)?;
                return result;
            }
        }
        match events.recv_timeout(Duration::from_millis(4)) {
            Ok(Event::Ready) => {
                if started.is_some() {
                    failure = Some(transport_error());
                    break;
                }
                match record.grant_execution(startup + STARTUP_TIMEOUT, || {
                    permit.send(()).map_err(|_| transport_error())
                }) {
                    Ok(time) => started = Some(time), // Parent clock, including writes and result decoding.
                    Err(error) => {
                        failure = Some(error);
                        break;
                    }
                }
            }
            Ok(Event::Result(value)) => {
                result = Some(value);
            }
            Ok(Event::WriterDone) => writer_done = true,
            Ok(Event::StderrDone) => stderr_done = true,
            Ok(Event::Failed(error)) => {
                failure = Some(error);
                break;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                if result.is_some() && writer_done && stderr_done {
                    // All pipe threads can close before the OS reports child exit.
                    // Continue the same run/deadline; EOF alone is not a failure
                    // and is never enough to publish success.
                    thread::sleep(Duration::from_millis(4));
                } else {
                    failure = Some(transport_error());
                    break;
                }
            }
        }
    }
    record.reserve(FAILED);
    record.mark_stop();
    record.phase(RunState::Stopping);
    drop(permit); // Unblock a writer still awaiting execution permission.
    let stop_error = if record.reason.load(Ordering::SeqCst) == CANCELLED {
        cancelled()
    } else {
        failure.unwrap_or_else(transport_error)
    };
    // Completion is published by the owner only after this process and all pipes exit.
    drop(process);
    Err(stop_error)
}

fn read_response(
    mut stdout: impl Read,
    id: &str,
    events: &mpsc::Sender<Event>,
) -> Result<Result<ScriptResult, ScriptError>, ScriptError> {
    let ready: transport::WorkerMessage =
        transport::read_frame(&mut stdout, transport::INIT_BYTES)?;
    match ready {
        transport::WorkerMessage::Ready { run_id } if run_id == id => {}
        _ => return Err(transport_error()),
    }
    events.send(Event::Ready).map_err(|_| transport_error())?;
    let completed: transport::WorkerMessage = transport::read_frame(&mut stdout, MAX_RESULT_BYTES)?;
    let result = match completed {
        transport::WorkerMessage::Completed { run_id, result } if run_id == id => result,
        _ => return Err(transport_error()),
    };
    match &result {
        Ok(result) => validate_result(result)?,
        Err(error) => {
            if error.code.len() > 128 || error.message.len() > 16 * 1024 {
                return Err(transport_error());
            }
        }
    }
    transport::require_eof(stdout)?;
    Ok(result)
}

fn collect_stderr(mut stderr: impl Read) -> Result<(), ScriptError> {
    let mut chunk = [0; 4096];
    let mut total = 0;
    loop {
        let count = stderr.read(&mut chunk).map_err(|_| transport_error())?;
        if count == 0 {
            return Ok(());
        }
        total += count;
        if total > STDERR_BYTES {
            return Err(ScriptError::new(
                "scriptStderrBytesExceeded",
                "脚本子进程的错误输出超过 16 KiB。",
            ));
        }
    }
}

fn transport_error() -> ScriptError {
    ScriptError::new("scriptTransport", "脚本子进程消息不完整或格式错误。")
}
fn cancelled() -> ScriptError {
    ScriptError::new("scriptCancelled", "脚本已取消。")
}

#[cfg(test)]
#[path = "supervisor_tests.rs"]
mod tests;
