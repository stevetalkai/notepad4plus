//! Completion means process::execute has reaped the child and its pipe threads.
use super::{
    access,
    engine::EngineResult,
    models::{ValidationPhase, ValidationStatus},
    process,
    protocol::WorkerRequest,
};
use crate::files::FileError;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Condvar, Mutex,
};
use std::thread::JoinHandle;

pub(super) struct ValidationRun {
    pub id: String,
    pub request_id: String,
    pub cancel: AtomicBool,
    result: Mutex<Option<EngineResult>>,
    done: Condvar,
    thread: Mutex<Option<JoinHandle<()>>>,
}
impl ValidationRun {
    pub(super) fn new(request_id: String) -> Arc<Self> {
        Arc::new(Self {
            id: uuid::Uuid::new_v4().to_string(),
            request_id,
            cancel: AtomicBool::new(false),
            result: Mutex::new(None),
            done: Condvar::new(),
            thread: Mutex::new(None),
        })
    }
    pub(super) fn spawn(self: &Arc<Self>, request: WorkerRequest) {
        self.spawn_using(request, process::execute);
    }
    fn spawn_using(
        self: &Arc<Self>,
        request: WorkerRequest,
        execute: impl FnOnce(WorkerRequest, &AtomicBool) -> EngineResult + Send + 'static,
    ) {
        // Hold the handle slot during registration so a concurrent waiter can
        // never detach a thread that has not been assigned yet.
        let mut slot = self.thread.lock().unwrap_or_else(|x| x.into_inner());
        let run = self.clone();
        match std::thread::Builder::new()
            .name("xml-validation".into())
            .spawn(move || {
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    execute(request, &run.cancel)
                }))
                .unwrap_or_else(|_| EngineResult::failure("worker_protocol"));
                let mut stored = run.result.lock().unwrap_or_else(|x| x.into_inner());
                *stored = Some(if run.cancel.load(Ordering::SeqCst) {
                    EngineResult::failure("cancelled")
                } else {
                    result
                });
                run.done.notify_all();
            }) {
            Ok(handle) => *slot = Some(handle),
            Err(_) => {
                *self.result.lock().unwrap_or_else(|x| x.into_inner()) =
                    Some(EngineResult::failure("unavailable"));
                self.done.notify_all();
            }
        }
    }
    pub(super) fn request_cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }
    pub(super) fn wait(&self) {
        let mut result = self.result.lock().unwrap_or_else(|x| x.into_inner());
        while result.is_none() {
            result = self.done.wait(result).unwrap_or_else(|x| x.into_inner());
        }
        drop(result);
        if let Some(handle) = self.thread.lock().unwrap_or_else(|x| x.into_inner()).take() {
            let _ = handle.join();
        }
    }
    pub(super) async fn wait_async(self: &Arc<Self>) -> Result<(), FileError> {
        let run = self.clone();
        tauri::async_runtime::spawn_blocking(move || run.wait())
            .await
            .map_err(|_| access::unavailable())
    }
    pub(super) fn status(&self, session_id: &str) -> ValidationStatus {
        let result = self
            .result
            .lock()
            .unwrap_or_else(|x| x.into_inner())
            .clone()
            .map(|result| {
                if self.cancel.load(Ordering::SeqCst) {
                    EngineResult::failure("cancelled")
                } else {
                    result
                }
            });
        ValidationStatus {
            session_id: session_id.into(),
            run_id: self.id.clone(),
            request_id: self.request_id.clone(),
            phase: if result.is_some() {
                ValidationPhase::Completed
            } else {
                ValidationPhase::Running
            },
            result,
        }
    }
}
#[cfg(test)]
#[path = "runs_tests.rs"]
mod tests;
