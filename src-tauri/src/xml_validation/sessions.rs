//! A model restores the app-wide selection once. All asynchronous operations
//! carry the session object and operation revision, never merely a model name.
use super::{
    access,
    engine::EngineMode,
    models::XmlContext,
    resources::{DirectoryGrant, FileGrant},
    runs::ValidationRun,
    store::{rule_mode, Restored},
};
use crate::files::FileError;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard},
};

pub(super) struct Session {
    pub id: String,
    pub model_id: String,
    pub data: Mutex<SessionData>,
}
pub(super) struct SessionData {
    pub alive: bool,
    pub operation: u64,
    pub choosing: bool,
    pub mode: EngineMode,
    pub rule: Option<FileGrant>,
    pub unavailable_rule: Option<FileGrant>,
    pub base: Option<DirectoryGrant>,
    pub directories: Vec<DirectoryGrant>,
    pub unreadable_resources: Vec<String>,
    pub current_run: Option<String>,
    pub runs: HashMap<String, Arc<ValidationRun>>,
}
impl Session {
    pub(super) fn new(model_id: String, restored: Restored) -> Self {
        let mode = restored
            .rule
            .as_ref()
            .or(restored.unavailable_rule.as_ref())
            .and_then(rule_mode)
            .unwrap_or(EngineMode::Syntax);
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            model_id,
            data: Mutex::new(SessionData {
                alive: true,
                operation: 0,
                choosing: false,
                mode,
                rule: restored.rule,
                unavailable_rule: restored.unavailable_rule,
                base: None,
                directories: restored.directories,
                unreadable_resources: vec![],
                current_run: None,
                runs: HashMap::new(),
            }),
        }
    }
    pub(super) fn lock(&self) -> MutexGuard<'_, SessionData> {
        self.data.lock().unwrap_or_else(|x| x.into_inner())
    }
    pub(super) fn context(&self, warning: Option<FileError>) -> XmlContext {
        let data = self.lock();
        self.context_locked(&data, warning)
    }
    pub(super) fn context_locked(
        &self,
        data: &SessionData,
        warning: Option<FileError>,
    ) -> XmlContext {
        XmlContext {
            model_id: self.model_id.clone(),
            session_id: self.id.clone(),
            mode: data.mode,
            rule_name: data
                .rule
                .as_ref()
                .or(data.unavailable_rule.as_ref())
                .map(|rule| {
                    rule.path
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned()
                }),
            restore_error: data
                .unavailable_rule
                .as_ref()
                .map(|_| "restore_failed".into()),
            warning,
        }
    }
    pub(super) fn begin(
        &self,
        mode: Option<EngineMode>,
        choosing: bool,
    ) -> Result<(u64, Vec<Arc<ValidationRun>>), FileError> {
        let mut data = self.lock();
        if !data.alive || data.choosing {
            return Err(access::changed());
        }
        data.operation += 1;
        data.choosing = choosing;
        if let Some(mode) = mode {
            data.mode = mode;
        }
        let runs = data.runs.values().cloned().collect::<Vec<_>>();
        for run in &runs {
            run.request_cancel();
        }
        Ok((data.operation, runs))
    }
    pub(super) fn ensure(&self, operation: u64) -> Result<(), FileError> {
        let data = self.lock();
        ensure(&data, operation)
    }
    pub(super) fn end_choice(&self, operation: u64) {
        let mut data = self.lock();
        if data.operation == operation {
            data.choosing = false;
        }
    }
    pub(super) fn close(&self) -> Vec<Arc<ValidationRun>> {
        let mut data = self.lock();
        data.alive = false;
        data.operation += 1;
        data.choosing = false;
        let runs = data.runs.values().cloned().collect::<Vec<_>>();
        for run in &runs {
            run.request_cancel();
        }
        runs
    }
}
pub(super) fn ensure(data: &SessionData, operation: u64) -> Result<(), FileError> {
    if data.alive && data.operation == operation {
        Ok(())
    } else {
        Err(access::changed())
    }
}
pub(super) async fn wait_all(runs: Vec<Arc<ValidationRun>>) -> Result<(), FileError> {
    // Cancellation was already sent to all runs before waiting on any one.
    for run in runs {
        run.wait_async().await?;
    }
    Ok(())
}
