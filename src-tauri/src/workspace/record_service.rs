use super::{
    paths,
    records::RecordsResult,
    session::{Session, WorkspaceInfo},
    WorkspaceSessions,
};
use crate::files::FileError;
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct RestoreResult {
    pub root: Option<WorkspaceInfo>,
    pub warning: Option<FileError>,
}

fn restore_warning(session: &Session) -> Option<FileError> {
    session
        .restore_warning
        .clone()
        .or_else(|| session.records.snapshot().warning)
}

impl WorkspaceSessions {
    pub(super) fn current_info(&self) -> Result<Option<WorkspaceInfo>, FileError> {
        Ok(self.lock()?.info())
    }
    pub(super) fn list_records(&self) -> Result<RecordsResult, FileError> {
        let session = self.lock()?;
        Ok(session.records.snapshot())
    }

    pub(super) fn clear_recent(&self) -> Result<RecordsResult, FileError> {
        let mut session = self.lock()?;
        session.records.clear_recent();
        Ok(session.records.snapshot())
    }

    pub(super) fn toggle_favorite(&self, workspace_id: &str) -> Result<RecordsResult, FileError> {
        let mut session = self.lock()?;
        let path = session.path(workspace_id)?;
        session.records.toggle_favorite(&path);
        Ok(session.records.snapshot())
    }

    pub(super) fn open_saved(&self, record_id: &str) -> Result<WorkspaceInfo, FileError> {
        self.open_saved_before_complete(record_id, || {})
    }

    pub(super) fn open_saved_before_complete(
        &self,
        record_id: &str,
        before_complete: impl FnOnce(),
    ) -> Result<WorkspaceInfo, FileError> {
        // Even an invalid or failing manual request has priority over a startup restoration.
        let revision = self.begin_pick()?;
        let path = self.lock()?.records.path_for_id(record_id).ok_or_else(|| {
            FileError::new(
                "workspaceRecordMissing",
                "registered workspace record required",
            )
        })?;
        let prepared = paths::saved_root(&path)?;
        before_complete();
        self.install_registered(revision, prepared, Some(record_id))
    }

    pub(super) fn cancel_restore(&self) -> Result<(), FileError> {
        self.begin_pick().map(|_| ())
    }

    pub(super) fn restore(&self) -> Result<RestoreResult, FileError> {
        self.restore_before_complete(|| {})
    }

    pub(super) fn restore_before_complete(
        &self,
        before_complete: impl FnOnce(),
    ) -> Result<RestoreResult, FileError> {
        let (revision, last) = {
            let mut session = self.lock()?;
            if session.picker_revision != 0 {
                return Ok(RestoreResult {
                    root: None,
                    warning: restore_warning(&session),
                });
            }
            if session.restore_started {
                return Ok(RestoreResult {
                    root: session.info(),
                    warning: restore_warning(&session),
                });
            }
            session.restore_started = true;
            (session.picker_revision, session.records.last())
        };
        let Some(last) = last else {
            return Ok(RestoreResult {
                root: None,
                warning: self.list_records()?.warning,
            });
        };
        let prepared = paths::saved_root(&last.path);
        before_complete();
        match prepared {
            Ok(prepared) => {
                // The intent revision is checked while the root and records are committed together.
                match self.install(revision, prepared) {
                    Ok(root) => Ok(RestoreResult {
                        root: Some(root),
                        warning: self.list_records()?.warning,
                    }),
                    Err(error) if error.code == "workspaceChanged" => Ok(RestoreResult {
                        root: None,
                        warning: self.list_records()?.warning,
                    }),
                    Err(error) => Err(error),
                }
            }
            Err(error) => {
                let mut session = self.lock()?;
                if session.picker_revision != revision {
                    return Ok(RestoreResult {
                        root: None,
                        warning: restore_warning(&session),
                    });
                }
                if error.code == "workspaceRecordUnavailable" {
                    session.records.clear_last();
                }
                session.restore_warning = Some(error);
                Ok(RestoreResult {
                    root: None,
                    warning: restore_warning(&session),
                })
            }
        }
    }
}
