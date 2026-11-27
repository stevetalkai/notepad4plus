use super::{
    engine::{EngineMode, EngineResult},
    process_limits::{self, ProcessGuard},
    protocol::{self, ProtocolResult, WorkerMessage, WorkerRequest},
    transport,
};
use std::{
    io::Read,
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const DEADLINE: Duration = Duration::from_secs(10);
const POLL_INTERVAL: Duration = Duration::from_millis(4);
const STDERR_BYTES: usize = 64 * 1024;

enum Event {
    Ready,
    Result(EngineResult),
    WriterDone,
    StderrDone,
    Failed(&'static str),
}

struct OwnedProcess {
    child: Child,
    guard: Option<ProcessGuard>,
    threads: Vec<JoinHandle<()>>,
}

impl OwnedProcess {
    fn finish(&mut self) -> ProtocolResult<()> {
        // Never publish completion while an owned child is still alive. In a
        // rare OS wait failure, retain ownership and retry rather than detach.
        loop {
            let _ = self.child.kill();
            if self.child.wait().is_ok() {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        let mut panicked = false;
        for handle in self.threads.drain(..) {
            panicked |= handle.join().is_err();
        }
        self.guard.take();
        if panicked {
            Err("worker_protocol")
        } else {
            Ok(())
        }
    }
}

impl Drop for OwnedProcess {
    fn drop(&mut self) {
        let _ = self.finish();
    }
}

/// The caller keeps this spawning thread alive for the full owned child lifetime.
/// This function returns only after the child and all three pipe threads exit.
pub(crate) fn execute(request: WorkerRequest, cancel: &AtomicBool) -> EngineResult {
    execute_with_spawn_observer(request, cancel, &mut |_| {})
}

/// Notify trusted native callers only after owning an actually spawned child.
/// A callback panic still unwinds through OwnedProcess and reaps that child.
pub(crate) fn execute_with_spawn_observer(
    request: WorkerRequest,
    cancel: &AtomicBool,
    on_spawn: &mut dyn FnMut(u32),
) -> EngineResult {
    let executable = match std::env::current_exe() {
        Ok(executable) => executable,
        Err(_) => return EngineResult::failure("unavailable"),
    };
    execute_at(&executable, request, cancel, on_spawn)
}

fn execute_at(
    executable: &Path,
    mut request: WorkerRequest,
    cancel: &AtomicBool,
    on_spawn: &mut dyn FnMut(u32),
) -> EngineResult {
    if cancel.load(Ordering::SeqCst) {
        return EngineResult::failure("cancelled");
    }
    // Also remove unused grants before serialization (including non-UTF8 paths).
    if request.mode == EngineMode::Syntax {
        request.rule = None;
        request.base = None;
        request.directories.clear();
    }
    let result = protocol::validate_request(&request)
        .and_then(|()| transport::encode(&request, protocol::MAX_REQUEST_BYTES, "too_large"));
    let input = match result {
        Ok(input) => input,
        Err(code) => return EngineResult::failure(code),
    };
    if cancel.load(Ordering::SeqCst) {
        return EngineResult::failure("cancelled");
    }
    match supervise(executable, &request.run_id, input, cancel, on_spawn) {
        Ok(result) => result,
        Err(code) => EngineResult::failure(code),
    }
}

fn supervise(
    executable: &Path,
    run_id: &str,
    input: Vec<u8>,
    cancel: &AtomicBool,
    on_spawn: &mut dyn FnMut(u32),
) -> ProtocolResult<EngineResult> {
    let mut command = Command::new(executable);
    command
        .arg("--xml-worker")
        .arg(run_id)
        .arg(std::process::id().to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW; redirected pipes.
    }
    let child = command.spawn().map_err(|_| "unavailable")?;
    // Includes Job setup, readiness, input transfer, parsing and output transfer.
    let started = Instant::now();
    let mut process = OwnedProcess {
        child,
        guard: None,
        threads: Vec::new(),
    };
    on_spawn(process.child.id());
    process.guard = Some(process_limits::attach(&process.child)?);
    let mut stdin = process.child.stdin.take().ok_or("worker_protocol")?;
    let stdout = process.child.stdout.take().ok_or("worker_protocol")?;
    let stderr = process.child.stderr.take().ok_or("worker_protocol")?;
    let (events_tx, events) = mpsc::channel();
    // Declared after process: every early return drops this sender before the
    // process owner joins a writer that might still be waiting for permission.
    let (permit, permission) = mpsc::sync_channel(1);
    let reader_events = events_tx.clone();
    let id = run_id.to_owned();
    process.threads.push(
        thread::Builder::new()
            .name("xml-stdout".into())
            .spawn(move || {
                let event = match read_response(stdout, &id, &reader_events) {
                    Ok(result) => Event::Result(result),
                    Err(code) => Event::Failed(code),
                };
                let _ = reader_events.send(event);
            })
            .map_err(|_| "unavailable")?,
    );
    let writer_events = events_tx.clone();
    process.threads.push(
        thread::Builder::new()
            .name("xml-stdin".into())
            .spawn(move || {
                let result = permission
                    .recv()
                    .map_err(|_| "cancelled")
                    .and_then(|()| transport::write_frame(&mut stdin, &input));
                drop(stdin); // The worker requires EOF before validating text.
                let event = match result {
                    Ok(()) => Event::WriterDone,
                    Err(code) => Event::Failed(code),
                };
                let _ = writer_events.send(event);
            })
            .map_err(|_| "unavailable")?,
    );
    process.threads.push(
        thread::Builder::new()
            .name("xml-stderr".into())
            .spawn(move || {
                let event = match collect_stderr(stderr) {
                    Ok(()) => Event::StderrDone,
                    Err(code) => Event::Failed(code),
                };
                let _ = events_tx.send(event);
            })
            .map_err(|_| "unavailable")?,
    );

    let mut ready = false;
    let mut result = None;
    let mut writer_done = false;
    let mut stderr_done = false;
    let outcome = loop {
        if cancel.load(Ordering::SeqCst) {
            break Err("cancelled");
        }
        if started.elapsed() >= DEADLINE {
            break Err("timeout");
        }
        let exit = match process.child.try_wait() {
            Ok(exit) => exit,
            Err(_) => break Err("worker_protocol"),
        };
        if exit.is_some_and(|status| !status.success()) {
            break Err("worker_protocol");
        }
        if exit.is_some() && writer_done && stderr_done {
            if let Some(result) = result.take() {
                break Ok(result);
            }
        }
        match events.recv_timeout(POLL_INTERVAL) {
            Ok(Event::Ready) => {
                if ready || permit.send(()).is_err() {
                    break Err("worker_protocol");
                }
                ready = true;
            }
            Ok(Event::Result(value)) => {
                if !ready || result.replace(value).is_some() {
                    break Err("worker_protocol");
                }
            }
            Ok(Event::WriterDone) => writer_done = true,
            Ok(Event::StderrDone) => stderr_done = true,
            Ok(Event::Failed(code)) => break Err(code),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                if result.is_none() || !writer_done || !stderr_done {
                    break Err("worker_protocol");
                }
                // EOF alone is insufficient; wait until the OS reports exit.
                thread::sleep(POLL_INTERVAL);
            }
        }
    };
    drop(permit);
    let cleanup = process.finish();
    // Cancellation/timeout that arrived before actual cleanup is still terminal.
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled");
    }
    if outcome.is_ok() && started.elapsed() >= DEADLINE {
        return Err("timeout");
    }
    cleanup?;
    outcome
}

fn read_response(
    mut stdout: impl Read,
    run_id: &str,
    events: &mpsc::Sender<Event>,
) -> ProtocolResult<EngineResult> {
    let ready: WorkerMessage =
        transport::read_frame(&mut stdout, protocol::READY_BYTES, "worker_protocol")?;
    match ready {
        WorkerMessage::Ready { run_id: id } if id == run_id => {}
        _ => return Err("worker_protocol"),
    }
    events.send(Event::Ready).map_err(|_| "worker_protocol")?;
    let completed: WorkerMessage =
        transport::read_frame(&mut stdout, protocol::MAX_OUTPUT_BYTES, "too_many_errors")?;
    let result = match completed {
        WorkerMessage::Completed { run_id: id, result } if id == run_id => result,
        _ => return Err("worker_protocol"),
    };
    protocol::validate_result(&result)?;
    transport::require_eof(stdout)?;
    Ok(result)
}

fn collect_stderr(mut stderr: impl Read) -> ProtocolResult<()> {
    let mut chunk = [0; 4096];
    let mut total = 0usize;
    loop {
        let count = stderr.read(&mut chunk).map_err(|_| "worker_protocol")?;
        if count == 0 {
            return Ok(());
        }
        total += count;
        if total > STDERR_BYTES {
            return Err("worker_protocol");
        }
    }
}

#[cfg(test)]
#[path = "process_tests.rs"]
mod tests;
