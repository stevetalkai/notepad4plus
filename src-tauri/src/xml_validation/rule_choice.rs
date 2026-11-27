//! Choosing an external rule file or an additional folder for one validation
//! session. The pickers are shown by the caller; grants are only created here,
//! and every step checks that the choice is still the session's current
//! operation. A rejected parent-folder prompt retains the selected rule,
//! matching main XMLValidationBridge.swift.
use super::{
    access,
    engine::EngineMode,
    models::XmlContext,
    resources::{grant_directory, grant_file, DirectoryGrant, FileGrant},
    sessions::{self, Session},
    state::{Core, XmlValidationState},
    store::rule_mode,
};
use crate::files::FileError;
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::{AppHandle, Manager};

pub use super::models::SelectionResponse;

/// A choice in progress; dropping it ends the choice.
pub struct RuleChoice {
    core: Arc<Core>,
    session: Arc<Session>,
    operation: u64,
}

impl Drop for RuleChoice {
    fn drop(&mut self) {
        self.session.end_choice(self.operation);
    }
}

/// A picked rule file (.xsd or .dtd), granted when it was picked.
pub struct ChosenRule(FileGrant);

impl ChosenRule {
    pub fn folder(&self) -> Option<&Path> {
        self.0.path.parent()
    }
}

impl RuleChoice {
    /// Waits for the session's running validations, then claims the session.
    pub async fn begin(
        app: &AppHandle,
        session_id: &str,
        mode: EngineMode,
    ) -> Result<Self, FileError> {
        let core = app.state::<XmlValidationState>().core.clone();
        let session = core.session(session_id)?;
        let (operation, runs) = session.begin(Some(mode), true)?;
        let choice = RuleChoice {
            core,
            session,
            operation,
        };
        sessions::wait_all(runs).await?;
        choice.current()?;
        Ok(choice)
    }

    /// Fails once the session has a newer operation or validation has closed.
    pub fn current(&self) -> Result<(), FileError> {
        self.core.current(&self.session, self.operation)
    }

    /// Where a folder picker starts: beside the first unreadable resource, else
    /// the declared-DTD base or the rule's folder, else the document base.
    pub fn folder_hint(&self) -> Option<PathBuf> {
        let data = self.session.lock();
        data.unreadable_resources
            .first()
            .and_then(|uri| reqwest::Url::parse(uri).ok())
            .and_then(|uri| uri.to_file_path().ok())
            .and_then(|path| path.parent().map(PathBuf::from))
            .or_else(|| {
                if data.mode == EngineMode::DeclaredDTD {
                    data.base.as_ref().map(|x| x.path.clone())
                } else {
                    data.rule
                        .as_ref()
                        .and_then(|x| x.path.parent().map(PathBuf::from))
                }
                .or_else(|| data.base.as_ref().map(|x| x.path.clone()))
            })
    }

    /// Grants a picked rule file, which must be an XSD or DTD.
    pub fn rule(&self, path: &Path) -> Result<ChosenRule, FileError> {
        let rule = grant_file(path).map_err(|_| access::unavailable())?;
        if rule_mode(&rule).is_none() {
            return Err(FileError::new("choose_rule", ""));
        }
        Ok(ChosenRule(rule))
    }

    /// Whether a folder authorized earlier already contains the rule's folder.
    pub fn rule_folder_authorized(&self, rule: &ChosenRule) -> bool {
        let Some(parent) = rule.folder() else {
            return false;
        };
        self.core
            .store
            .lock()
            .unwrap_or_else(|x| x.into_inner())
            .restore()
            .directories
            .iter()
            .any(|directory| parent.starts_with(&directory.path))
    }

    /// Applies the choice. A rule file must still be the one that was picked.
    pub fn finish(
        self,
        rule: Option<ChosenRule>,
        folder: Option<&Path>,
    ) -> Result<SelectionResponse, FileError> {
        let folder = folder
            .map(|path| grant_directory(path).map_err(|_| access::unavailable()))
            .transpose()?;
        let rule = rule.map(|rule| rule.0);
        if let Some(rule) = &rule {
            if !grant_file(&rule.path).is_ok_and(|current| current == *rule) {
                return Err(access::unavailable());
            }
        }
        finish_selection(&self.core, &self.session, self.operation, rule, folder)
    }

    /// Nothing was chosen; the current context is returned unchanged.
    pub fn cancelled(self) -> SelectionResponse {
        response(&self.core, &self.session, true)
    }
}

fn response(core: &Core, session: &Session, cancelled: bool) -> SelectionResponse {
    let warning = core
        .store
        .lock()
        .unwrap_or_else(|x| x.into_inner())
        .warning();
    SelectionResponse {
        cancelled,
        context: session.context(warning.clone()),
        warning,
    }
}

pub(super) fn finish_selection(
    core: &Core,
    session: &Arc<Session>,
    operation: u64,
    rule: Option<FileGrant>,
    directory: Option<DirectoryGrant>,
) -> Result<SelectionResponse, FileError> {
    core.active()?;
    let mut data = session.lock();
    sessions::ensure(&data, operation)?;
    let mut store = core.store.lock().unwrap_or_else(|x| x.into_inner());
    let warning = store.selection(rule.clone(), directory.clone()).err();
    if let Some(rule) = rule {
        data.mode = rule_mode(&rule).ok_or_else(|| FileError::new("choose_rule", ""))?;
        data.rule = Some(rule);
        data.unavailable_rule = None;
        data.unreadable_resources.clear();
    } else if let Some(directory) = &directory {
        if data.base.is_none() && (data.rule.is_none() || data.mode == EngineMode::DeclaredDTD) {
            data.base = Some(directory.clone());
        }
    }
    if let Some(directory) = directory {
        data.directories.retain(|old| old.path != directory.path);
        data.directories.push(directory);
    }
    Ok(SelectionResponse {
        cancelled: false,
        context: session.context_locked(&data, warning.clone()),
        warning,
    })
}

pub(super) async fn clear(
    state: &XmlValidationState,
    session_id: &str,
) -> Result<XmlContext, FileError> {
    let session = state.core.session(session_id)?;
    let (operation, runs) = session.begin(None, false)?;
    sessions::wait_all(runs).await?;
    state.core.current(&session, operation)?;
    let mut data = session.lock();
    sessions::ensure(&data, operation)?;
    let mut store = state.core.store.lock().unwrap_or_else(|x| x.into_inner());
    let warning = store.clear().err();
    data.rule = None;
    data.unavailable_rule = None;
    data.unreadable_resources.clear();
    data.mode = EngineMode::Syntax;
    // main validationController.clearRule selects syntax while retaining all
    // native directory grants and the first declared-DTD base.
    Ok(session.context_locked(&data, warning))
}
