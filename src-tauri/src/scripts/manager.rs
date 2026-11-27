use super::{process_limits::ProcessGuard, protocol::*, supervisor, transport};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::Instant,
};

pub(super) const OPEN: u8 = 0;
pub(super) const SUCCEEDED: u8 = 1;
pub(super) const CANCELLED: u8 = 2;
pub(super) const TIMED_OUT: u8 = 3;
pub(super) const FAILED: u8 = 4;
const RETAINED_RESULTS: usize = 1;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptUpdate {
    pub run_id: String,
    pub state: RunState,
    pub result: Option<ScriptResult>,
    pub error: Option<ScriptError>,
    pub metrics: RunMetrics,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunMetrics {
    pub ready_ms: Option<f64>,
    pub stop_requested_ms: Option<f64>,
    pub process_exited_ms: Option<f64>,
    pub pipes_finished_ms: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RunState {
    Starting,
    Running,
    Stopping,
    Completed,
}

pub(super) struct Record {
    pub id: String,
    pub reason: AtomicU8,
    pub update: Mutex<ScriptUpdate>,
    pub created: Instant,
    pub stop_requested_us: AtomicU64,
}

impl Record {
    pub fn reserve(&self, reason: u8) -> bool {
        self.reason
            .compare_exchange(OPEN, reason, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    }
    pub fn mark_stop(&self) {
        let elapsed = self
            .created
            .elapsed()
            .as_micros()
            .max(1)
            .min(u64::MAX as u128) as u64;
        let _ =
            self.stop_requested_us
                .compare_exchange(0, elapsed, Ordering::SeqCst, Ordering::SeqCst);
    }
    pub fn phase(&self, state: RunState) {
        let mut update = self
            .update
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if update.state != RunState::Completed && self.reason.load(Ordering::SeqCst) != CANCELLED {
            update.state = state;
            if state == RunState::Running {
                update.metrics.ready_ms = Some(self.created.elapsed().as_secs_f64() * 1000.0);
            }
        }
    }
    pub fn grant_execution(
        &self,
        startup_deadline: Instant,
        permit: impl FnOnce() -> Result<(), ScriptError>,
    ) -> Result<Instant, ScriptError> {
        // Cancellation uses this same mutex. Either permission is sent first,
        // or cancellation wins and no execution message is authorized.
        let mut update = self.update.lock().map_err(|_| unavailable())?;
        if self.reason.load(Ordering::SeqCst) != OPEN {
            return Err(ScriptError::new("scriptCancelled", "脚本已取消。"));
        }
        let now = Instant::now();
        if now >= startup_deadline {
            self.reserve(TIMED_OUT);
            self.mark_stop();
            return Err(ScriptError::new(
                "scriptStartupTimeout",
                "脚本子进程在 5 秒内未完成启动，已请求停止。",
            ));
        }
        if update.state != RunState::Starting {
            return Err(unavailable());
        }
        update.state = RunState::Running;
        update.metrics.ready_ms = Some(self.created.elapsed().as_secs_f64() * 1000.0);
        permit()?;
        Ok(now)
    }
    pub fn accept_success(&self, deadline: Instant) -> Result<(), ScriptError> {
        let _update = self.update.lock().map_err(|_| unavailable())?;
        if !self.reserve(SUCCEEDED) {
            return Err(ScriptError::new("scriptCancelled", "脚本已取消。"));
        }
        // Read the clock after reserving, catching a scheduler pause between
        // the previous deadline check and the terminal compare/exchange.
        if Instant::now() >= deadline {
            self.reason.store(TIMED_OUT, Ordering::SeqCst);
            return Err(ScriptError::new(
                "scriptResultTimeout",
                "脚本结果处理超过 800 毫秒，结果未采用。",
            ));
        }
        Ok(())
    }
    pub fn finish(&self, result: Result<ScriptResult, ScriptError>) {
        let mut update = self
            .update
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        self.reserve(FAILED);
        let result = if self.reason.load(Ordering::SeqCst) == CANCELLED {
            Err(ScriptError::new("scriptCancelled", "脚本已取消。"))
        } else {
            result
        };
        update.state = RunState::Completed;
        let stopped = self.stop_requested_us.load(Ordering::SeqCst);
        if stopped != 0 {
            update.metrics.stop_requested_ms = Some(stopped as f64 / 1000.0);
        }
        match result {
            Ok(result) => update.result = Some(result),
            Err(error) => update.error = Some(error),
        }
    }
}

struct Task {
    record: Arc<Record>,
    thread: Option<JoinHandle<()>>,
}

pub struct ScriptExecutions {
    executable: PathBuf,
    tasks: Mutex<BTreeMap<String, Task>>,
    closed: AtomicBool,
}

impl Default for ScriptExecutions {
    fn default() -> Self {
        Self {
            // Resolve exactly this application; never search PATH or invoke a shell.
            executable: std::env::current_exe().unwrap_or_default(),
            tasks: Mutex::new(BTreeMap::new()),
            closed: AtomicBool::new(false),
        }
    }
}

impl ScriptExecutions {
    #[cfg(any(test, feature = "test-support"))]
    pub fn for_executable(executable: PathBuf) -> Self {
        let mut manager = Self::default();
        manager.executable = executable;
        manager
    }

    pub fn is_running(&self) -> Result<bool, ScriptError> {
        let tasks = self.tasks.lock().map_err(|_| unavailable())?;
        Ok(tasks.values().any(|task| {
            task.record
                .update
                .lock()
                .map_or(true, |update| update.state != RunState::Completed)
        }))
    }

    pub fn start(&self, request: ScriptRequest) -> Result<ScriptUpdate, ScriptError> {
        // Serialize preparation as well as execution so repeated requests cannot
        // concurrently allocate a full transmission buffer while another run is active.
        let mut tasks = self.tasks.lock().map_err(|_| unavailable())?;
        if self.closed.load(Ordering::SeqCst) {
            return Err(ScriptError::new("scriptClosed", "脚本执行服务已经关闭。"));
        }
        if tasks.values().any(|task| {
            task.record
                .update
                .lock()
                .map_or(true, |update| update.state != RunState::Completed)
        }) {
            return Err(ScriptError::new(
                "scriptBusy",
                "已有脚本正在运行或退出，请稍后重试。",
            ));
        }
        let request = prepare_request(request)?;
        let id = uuid::Uuid::new_v4().to_string();
        let initialize = transport::encode(
            &transport::Initialize {
                run_id: id.clone(),
                default_locale: request.default_locale.clone(),
            },
            transport::INIT_BYTES,
        )?;
        let input = transport::encode(
            &transport::Execute {
                run_id: id.clone(),
                request,
            },
            MAX_REQUEST_BYTES,
        )?;
        // Join finished owners before removing their records; retain only bounded reports.
        for task in tasks.values_mut() {
            if let Some(handle) = task.thread.take() {
                let _ = handle.join();
            }
        }
        while tasks.len() >= RETAINED_RESULTS {
            let oldest = tasks
                .iter()
                .min_by_key(|(_, task)| task.record.created)
                .map(|(id, _)| id.clone());
            if let Some(oldest) = oldest {
                tasks.remove(&oldest);
            }
        }
        let update = ScriptUpdate {
            run_id: id.clone(),
            state: RunState::Starting,
            result: None,
            error: None,
            metrics: RunMetrics::default(),
        };
        let record = Arc::new(Record {
            id: id.clone(),
            reason: AtomicU8::new(OPEN),
            update: Mutex::new(update.clone()),
            created: Instant::now(),
            stop_requested_us: AtomicU64::new(0),
        });
        let owner = Arc::clone(&record);
        let executable = self.executable.clone();
        let thread = thread::Builder::new()
            .name("script-process-owner".into())
            .spawn(move || {
                // This thread both creates and reaps the child. Linux PDEATHSIG follows it.
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    supervisor::execute(&executable, &owner, initialize, input)
                }))
                .unwrap_or_else(|_| {
                    Err(ScriptError::new("scriptProcess", "脚本进程管理发生错误。"))
                });
                owner.finish(result);
            })
            .map_err(|_| ScriptError::new("scriptProcess", "无法创建脚本进程管理线程。"))?;
        tasks.insert(
            id,
            Task {
                record,
                thread: Some(thread),
            },
        );
        Ok(update)
    }

    pub fn read(&self, id: &str) -> Result<ScriptUpdate, ScriptError> {
        let tasks = self.tasks.lock().map_err(|_| unavailable())?;
        let task = tasks
            .get(id)
            .ok_or_else(|| ScriptError::new("scriptRunMissing", "此脚本运行记录已不存在。"))?;
        task.record
            .update
            .lock()
            .map(|update| update.clone())
            .map_err(|_| unavailable())
    }

    pub fn cancel(&self, id: &str) -> Result<bool, ScriptError> {
        let tasks = self.tasks.lock().map_err(|_| unavailable())?;
        let task = tasks
            .get(id)
            .ok_or_else(|| ScriptError::new("scriptRunMissing", "此脚本运行记录已不存在。"))?;
        let mut update = task.record.update.lock().map_err(|_| unavailable())?;
        if update.state == RunState::Completed {
            return Ok(false);
        }
        if !task.record.reserve(CANCELLED) {
            return Ok(false);
        }
        task.record.mark_stop();
        update.state = RunState::Stopping;
        Ok(true)
    }

    pub fn stop_all(&self) {
        let mut tasks = self.tasks.lock().unwrap_or_else(|error| error.into_inner());
        self.closed.store(true, Ordering::SeqCst);
        for task in tasks.values() {
            let mut update = task
                .record
                .update
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            if task.record.reserve(CANCELLED) {
                task.record.mark_stop();
                update.state = RunState::Stopping;
            }
        }
        for task in tasks.values_mut() {
            if let Some(handle) = task.thread.take() {
                let _ = handle.join();
            }
        }
    }
}

impl Drop for ScriptExecutions {
    fn drop(&mut self) {
        self.stop_all();
    }
}

pub(super) fn unavailable() -> ScriptError {
    ScriptError::new("scriptState", "脚本运行状态暂时不可用。")
}

/// Keeps the Job alive until the actual process is reaped, including unwinding.
pub(super) struct OwnedProcess {
    pub child: std::process::Child,
    pub guard: Option<ProcessGuard>,
    pub threads: Vec<JoinHandle<()>>,
    pub record: Arc<Record>,
}
impl Drop for OwnedProcess {
    fn drop(&mut self) {
        // Never publish "completed" until wait has confirmed this exact child exited.
        // A rare OS wait failure keeps the owner in cleanup, retaining the active slot.
        loop {
            let _ = self.child.kill();
            if self.child.wait().is_ok() {
                let mut update = self
                    .record
                    .update
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
                update.metrics.process_exited_ms =
                    Some(self.record.created.elapsed().as_secs_f64() * 1000.0);
                break;
            }
            thread::sleep(std::time::Duration::from_millis(10));
        }
        for handle in self.threads.drain(..) {
            let _ = handle.join();
        }
        self.record
            .update
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .metrics
            .pipes_finished_ms = Some(self.record.created.elapsed().as_secs_f64() * 1000.0);
        self.guard.take();
    }
}

#[cfg(test)]
#[path = "manager_tests.rs"]
mod tests;
