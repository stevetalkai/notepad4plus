use super::{
    access,
    engine::EngineMode,
    models::{StartRequest, ValidationStatus, XmlContext},
    protocol::WorkerRequest,
    runs::ValidationRun,
    sessions::{self, Session, SessionData},
    store::AccessStore,
};
use crate::files::FileError;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{AppHandle, Manager};

#[derive(Default)]
struct Registry {
    sessions: HashMap<String, Arc<Session>>,
    models: HashMap<String, String>,
}
pub struct XmlValidationState {
    pub(super) core: Arc<Core>,
}
pub(super) struct Core {
    closed: AtomicBool,
    registry: Mutex<Registry>,
    pub store: Mutex<AccessStore>,
}
impl XmlValidationState {
    /// Storage initialization failures are retained as context warnings; they
    /// never prevent the desktop app from starting or erase a damaged record.
    pub fn new(app: &AppHandle) -> Self {
        Self::from_path(
            app.path()
                .app_data_dir()
                .ok()
                .map(|directory| directory.join("xml-validation-access.json")),
        )
    }
    pub(super) fn from_path(path: Option<PathBuf>) -> Self {
        Self {
            core: Arc::new(Core {
                closed: AtomicBool::new(false),
                registry: Mutex::new(Registry::default()),
                store: Mutex::new(AccessStore::new(path)),
            }),
        }
    }
    pub(super) fn context(&self, model_id: &str) -> Result<XmlContext, FileError> {
        self.core.active()?;
        if model_id.is_empty() || model_id.len() > 32 * 1024 {
            return Err(access::unavailable());
        }
        {
            let registry = self.core.registry.lock().unwrap_or_else(|x| x.into_inner());
            if let Some(session) = registry
                .models
                .get(model_id)
                .and_then(|id| registry.sessions.get(id))
                .filter(|session| session.lock().alive)
            {
                let warning = self
                    .core
                    .store
                    .lock()
                    .unwrap_or_else(|x| x.into_inner())
                    .warning();
                return Ok(session.context(warning));
            }
        }
        // Opening/restoring native grants is outside the registry lock.
        let restored = self
            .core
            .store
            .lock()
            .unwrap_or_else(|x| x.into_inner())
            .restore();
        let warning = restored.warning.clone();
        let session = Arc::new(Session::new(model_id.into(), restored));
        let mut registry = self.core.registry.lock().unwrap_or_else(|x| x.into_inner());
        self.core.active()?;
        if let Some(existing) = registry
            .models
            .get(model_id)
            .and_then(|id| registry.sessions.get(id))
            .filter(|session| session.lock().alive)
        {
            return Ok(existing.context(warning));
        }
        registry.models.insert(model_id.into(), session.id.clone());
        registry
            .sessions
            .insert(session.id.clone(), session.clone());
        Ok(session.context(warning))
    }
    pub(super) async fn start(&self, request: StartRequest) -> Result<ValidationStatus, FileError> {
        let session = self.core.session(&request.session_id)?;
        if request.request_id.is_empty() || request.request_id.len() > 1024 {
            return Err(access::unavailable());
        }
        let (operation, previous) = session.begin(Some(request.mode), false)?;
        sessions::wait_all(previous).await?;
        self.core.current(&session, operation)?;
        let directories = self
            .core
            .store
            .lock()
            .unwrap_or_else(|x| x.into_inner())
            .restore()
            .directories;
        let run = ValidationRun::new(request.request_id);
        let mut data = session.lock();
        self.core.active()?;
        sessions::ensure(&data, operation)?;
        data.directories = directories;
        let worker = request_for(&data, run.id.clone(), request.text, request.mode);
        // Registration and spawning share the session lock. Close/new requests
        // cannot miss a just-registered run or wait on a never-started thread.
        data.runs.insert(run.id.clone(), run.clone());
        data.current_run = Some(run.id.clone());
        run.spawn(worker);
        Ok(run.status(&session.id))
    }
    pub(super) fn read(
        &self,
        session_id: &str,
        run_id: &str,
    ) -> Result<ValidationStatus, FileError> {
        let session = self.core.session(session_id)?;
        let run = self.core.run(&session, run_id)?;
        let status = run.status(session_id);
        if let Some(result) = &status.result {
            let mut data = session.lock();
            if data.current_run.as_deref() == Some(run_id)
                && result.error_code.as_deref() != Some("cancelled")
            {
                data.unreadable_resources = result
                    .unreadable_resources
                    .iter()
                    .map(|resource| resource.url.clone())
                    .collect();
            }
        }
        Ok(status)
    }
    pub(super) async fn cancel(
        &self,
        session_id: &str,
        run_id: &str,
    ) -> Result<ValidationStatus, FileError> {
        let session = self.core.session(session_id)?;
        let run = self.core.run(&session, run_id)?;
        run.request_cancel();
        run.wait_async().await?;
        Ok(run.status(session_id))
    }
    pub(super) async fn finish(&self, session_id: &str, run_id: &str) -> Result<(), FileError> {
        let session = self.core.session(session_id)?;
        let run = self.core.run(&session, run_id)?;
        run.request_cancel();
        run.wait_async().await?;
        let mut data = session.lock();
        if data
            .runs
            .get(run_id)
            .is_some_and(|registered| Arc::ptr_eq(registered, &run))
        {
            data.runs.remove(run_id);
        }
        Ok(())
    }
    pub(super) async fn release(&self, session_id: &str) -> Result<(), FileError> {
        let session = self.core.session(session_id)?;
        let runs = session.close();
        sessions::wait_all(runs).await?;
        let mut registry = self.core.registry.lock().unwrap_or_else(|x| x.into_inner());
        if registry
            .sessions
            .get(session_id)
            .is_some_and(|registered| Arc::ptr_eq(registered, &session))
        {
            registry.sessions.remove(session_id);
            if registry.models.get(&session.model_id) == Some(&session.id) {
                registry.models.remove(&session.model_id);
            }
        }
        Ok(())
    }
    /// Signal all runs before waiting; no registry/session/store lock is held
    /// across the child's real exit. This is the app-exit API, so late starts and
    /// selectors are rejected before cancellation begins.
    pub async fn cancel_all(&self) {
        self.core.closed.store(true, Ordering::SeqCst);
        let runs = self.core.all_runs();
        let _ = sessions::wait_all(runs).await;
    }
    /// Final app shutdown is synchronous: call outside UI/session locks (or in
    /// spawn_blocking). It rejects late registration, cancels and reaps children.
    pub fn shutdown(&self) {
        self.core.shutdown();
    }
}
impl Core {
    pub(super) fn active(&self) -> Result<(), FileError> {
        if self.closed.load(Ordering::SeqCst) {
            Err(access::unavailable())
        } else {
            Ok(())
        }
    }
    pub(super) fn session(&self, id: &str) -> Result<Arc<Session>, FileError> {
        self.active()?;
        let session = self
            .registry
            .lock()
            .unwrap_or_else(|x| x.into_inner())
            .sessions
            .get(id)
            .cloned()
            .ok_or_else(access::unavailable)?;
        if !session.lock().alive {
            return Err(access::changed());
        }
        Ok(session)
    }
    pub(super) fn current(&self, session: &Arc<Session>, operation: u64) -> Result<(), FileError> {
        self.active()?;
        session.ensure(operation)
    }
    fn run(&self, session: &Session, run_id: &str) -> Result<Arc<ValidationRun>, FileError> {
        session
            .lock()
            .runs
            .get(run_id)
            .cloned()
            .ok_or_else(access::unavailable)
    }
    fn all_runs(&self) -> Vec<Arc<ValidationRun>> {
        let sessions = self
            .registry
            .lock()
            .unwrap_or_else(|x| x.into_inner())
            .sessions
            .values()
            .cloned()
            .collect::<Vec<_>>();
        let mut runs = vec![];
        for session in sessions {
            runs.extend(session.close());
        }
        runs
    }
    fn shutdown(&self) {
        self.closed.store(true, Ordering::SeqCst);
        for run in self.all_runs() {
            run.wait();
        }
    }
}
impl Drop for Core {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn request_for(
    data: &SessionData,
    run_id: String,
    text: String,
    mode: EngineMode,
) -> WorkerRequest {
    WorkerRequest {
        run_id,
        text,
        mode,
        rule: if matches!(mode, EngineMode::Xsd | EngineMode::Dtd) {
            data.rule.clone()
        } else {
            None
        },
        base: if mode == EngineMode::DeclaredDTD {
            data.base.clone()
        } else {
            None
        },
        directories: if mode == EngineMode::Syntax {
            vec![]
        } else {
            data.directories.clone()
        },
    }
}

#[cfg(test)]
#[path = "state_tests.rs"]
mod tests;
