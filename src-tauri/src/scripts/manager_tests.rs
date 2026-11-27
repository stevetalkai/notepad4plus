use super::*;
use serde_json::json;

fn record() -> Arc<Record> {
    Arc::new(Record {
        id: "generated".into(),
        reason: AtomicU8::new(OPEN),
        created: Instant::now(),
        stop_requested_us: AtomicU64::new(0),
        update: Mutex::new(ScriptUpdate {
            run_id: "generated".into(),
            state: RunState::Starting,
            result: None,
            error: None,
            metrics: RunMetrics::default(),
        }),
    })
}

#[test]
fn cancellation_wins_over_late_valid_response_and_other_error() {
    let record = record();
    assert!(record.reserve(CANCELLED));
    assert!(!record.reserve(SUCCEEDED));
    record.finish(Ok(parse_output(
        json!("late output"),
        "original",
        Vec::new(),
    )
    .unwrap()));
    let update = record.update.lock().unwrap();
    assert_eq!(update.state, RunState::Completed);
    assert!(update.result.is_none());
    assert_eq!(update.error.as_ref().unwrap().code, "scriptCancelled");
}

#[test]
fn timeout_cannot_be_overwritten_by_success_or_cancel() {
    let record = record();
    assert!(record.reserve(TIMED_OUT));
    assert!(!record.reserve(SUCCEEDED));
    assert!(!record.reserve(CANCELLED));
}

#[test]
fn racing_terminal_reasons_only_one_can_claim_the_run() {
    let record = record();
    let threads: Vec<_> = [CANCELLED, TIMED_OUT, SUCCEEDED]
        .into_iter()
        .map(|reason| {
            let record = record.clone();
            thread::spawn(move || record.reserve(reason))
        })
        .collect();
    assert_eq!(
        threads
            .into_iter()
            .map(|handle| handle.join().unwrap())
            .filter(|won| *won)
            .count(),
        1
    );
}

#[test]
fn missing_executable_is_reported_and_does_not_leave_the_run_active() {
    let manager = ScriptExecutions {
        executable: PathBuf::from("/does-not-exist/notepad-script-worker"),
        tasks: Mutex::new(BTreeMap::new()),
        closed: AtomicBool::new(false),
    };
    let request = ScriptRequest {
        source: "function run(ctx) { return ctx.text; }".into(),
        ..ScriptRequest::default()
    };
    let started = manager.start(request.clone()).unwrap();
    let deadline = Instant::now() + std::time::Duration::from_secs(2);
    loop {
        let update = manager.read(&started.run_id).unwrap();
        if update.state == RunState::Completed {
            assert_eq!(update.error.unwrap().code, "scriptProcess");
            assert!(!manager.cancel(&started.run_id).unwrap());
            break;
        }
        assert!(Instant::now() < deadline);
        thread::sleep(std::time::Duration::from_millis(2));
    }
    assert!(manager.start(request).is_ok());
}

#[test]
fn window_shutdown_prevents_any_late_new_execution() {
    let manager = ScriptExecutions::default();
    manager.stop_all();
    let request = ScriptRequest {
        source: "function run(ctx) { return ctx.text; }".into(),
        ..Default::default()
    };
    assert_eq!(manager.start(request).unwrap_err().code, "scriptClosed");
}

#[test]
fn ready_after_startup_deadline_does_not_authorize_execution() {
    let record = record();
    let (permit, permission) = std::sync::mpsc::channel();
    let error = record
        .grant_execution(Instant::now(), || {
            permit.send(()).unwrap();
            Ok(())
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptStartupTimeout");
    assert!(permission.try_recv().is_err());
    assert_eq!(record.reason.load(Ordering::SeqCst), TIMED_OUT);
}

#[test]
fn cancelled_run_cannot_receive_a_ready_permission() {
    let record = record();
    let manager = ScriptExecutions {
        executable: PathBuf::new(),
        closed: AtomicBool::new(false),
        tasks: Mutex::new(BTreeMap::from([(
            record.id.clone(),
            Task {
                record: record.clone(),
                thread: None,
            },
        )])),
    };
    assert!(manager.cancel(&record.id).unwrap());
    let (permit, permission) = std::sync::mpsc::channel();
    let error = record
        .grant_execution(Instant::now() + std::time::Duration::from_secs(5), || {
            permit.send(()).unwrap();
            Ok(())
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptCancelled");
    assert!(permission.try_recv().is_err());
}

#[test]
fn completed_process_result_past_deadline_is_discarded_without_fake_stop_time() {
    let record = record();
    let error = record.accept_success(Instant::now()).unwrap_err();
    assert_eq!(error.code, "scriptResultTimeout");
    assert_eq!(record.reason.load(Ordering::SeqCst), TIMED_OUT);
    assert_eq!(record.stop_requested_us.load(Ordering::SeqCst), 0);
    assert!(!record.reserve(SUCCEEDED));
}
