use notepad_tauri_rebuild_lib::scripts::{
    protocol::{ScriptRequest, MAX_REQUEST_BYTES},
    worker_entry, RunState, ScriptExecutions,
};
use std::{
    io::{self, Read},
    thread,
    time::{Duration, Instant},
};

fn main() {
    if let Some(code) = worker_entry() {
        #[cfg(unix)]
        {
            // Development-only fault timing: the production worker has already
            // returned its complete response. Close this child's own pipes,
            // then delay actual exit so the supervisor must keep waiting.
            unsafe {
                libc::close(1);
                libc::close(2);
            }
            thread::sleep(Duration::from_millis(30));
        }
        std::process::exit(code);
    }
    let arguments: Vec<_> = std::env::args().skip(1).collect();
    let mut cancel_at = None;
    let mut drop_at = None;
    let mut sequence = false;
    match arguments.as_slice() {
        [] => {}
        [flag] if flag == "--sequence" => sequence = true,
        [sequence_flag, flag, millis]
            if sequence_flag == "--sequence" && flag == "--cancel-after-ms" =>
        {
            sequence = true;
            cancel_at = Some(Duration::from_millis(millis.parse().unwrap()));
        }
        [flag, millis] if flag == "--cancel-after-ms" => {
            cancel_at = Some(Duration::from_millis(millis.parse().unwrap()))
        }
        [flag, millis] if flag == "--drop-after-ms" => {
            drop_at = Some(Duration::from_millis(millis.parse().unwrap()))
        }
        _ => std::process::exit(64),
    }
    let mut bytes = Vec::new();
    io::stdin()
        .take(MAX_REQUEST_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .unwrap();
    assert!(bytes.len() <= MAX_REQUEST_BYTES);
    let manager = ScriptExecutions::default();
    if sequence {
        let requests: Vec<ScriptRequest> = serde_json::from_slice(&bytes).unwrap();
        assert!(requests.len() <= 16);
        let mut updates = Vec::new();
        for request in requests {
            updates.push(run(&manager, request, cancel_at.take(), None));
        }
        println!("{}", serde_json::to_string(&updates).unwrap());
        return;
    }
    let request: ScriptRequest = serde_json::from_slice(&bytes).unwrap();
    let update = run(&manager, request, cancel_at, drop_at);
    drop(manager);
    println!("{}", serde_json::to_string(&update).unwrap());
}

fn run(
    manager: &ScriptExecutions,
    request: ScriptRequest,
    mut cancel_at: Option<Duration>,
    drop_at: Option<Duration>,
) -> serde_json::Value {
    let begun = Instant::now();
    let initial = match manager.start(request) {
        Ok(initial) => initial,
        Err(error) => {
            return serde_json::json!({"state":"completed", "result":null, "error":error});
        }
    };
    loop {
        if drop_at.is_some_and(|at| begun.elapsed() >= at) {
            // The caller drops the manager with this run still live, before printing.
            return serde_json::json!({"managerDropped":true});
        }
        if cancel_at.is_some_and(|at| begun.elapsed() >= at) {
            manager.cancel(&initial.run_id).unwrap();
            cancel_at = None;
        }
        let update = manager.read(&initial.run_id).unwrap();
        if update.state == RunState::Completed {
            return serde_json::to_value(&update).unwrap();
        }
        assert!(begun.elapsed() < Duration::from_secs(10));
        thread::sleep(Duration::from_millis(2));
    }
}
