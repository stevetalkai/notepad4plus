use super::*;
use crate::xml_validation::engine::EngineMode;
use std::sync::mpsc;

fn request(run: &ValidationRun) -> WorkerRequest {
    WorkerRequest {
        run_id: run.id.clone(),
        text: "<root/>".into(),
        mode: EngineMode::Syntax,
        rule: None,
        base: None,
        directories: vec![],
    }
}
#[test]
fn xml_adapter_cancel_completes_only_after_owned_execution_returns() {
    let run = ValidationRun::new("request".into());
    let (started_tx, started_rx) = mpsc::channel();
    let (exit_tx, exit_rx) = mpsc::channel();
    run.spawn_using(request(&run), move |_, cancel| {
        started_tx.send(()).unwrap();
        exit_rx.recv().unwrap();
        assert!(cancel.load(Ordering::SeqCst));
        EngineResult::failure("unexpected")
    });
    started_rx.recv().unwrap();
    run.request_cancel();
    assert_eq!(run.status("session").phase, ValidationPhase::Running);
    exit_tx.send(()).unwrap();
    run.wait();
    let result = run.status("session");
    assert_eq!(result.phase, ValidationPhase::Completed);
    assert_eq!(
        result.result.unwrap().error_code.as_deref(),
        Some("cancelled")
    );
}
#[test]
fn xml_adapter_cancel_before_start_and_executor_panic_both_terminate() {
    let cancelled = ValidationRun::new("before".into());
    cancelled.request_cancel();
    cancelled.spawn_using(request(&cancelled), |_, cancel| {
        assert!(cancel.load(Ordering::SeqCst));
        EngineResult::failure("cancelled")
    });
    cancelled.wait();
    assert_eq!(
        cancelled
            .status("session")
            .result
            .unwrap()
            .error_code
            .as_deref(),
        Some("cancelled")
    );
    let panicked = ValidationRun::new("panic".into());
    panicked.spawn_using(request(&panicked), |_, _| panic!("owned executor failed"));
    panicked.wait();
    assert_eq!(
        panicked
            .status("session")
            .result
            .unwrap()
            .error_code
            .as_deref(),
        Some("worker_protocol")
    );
}
