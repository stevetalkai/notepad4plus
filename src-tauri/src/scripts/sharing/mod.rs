#[cfg(target_os = "linux")]
mod linux;
mod storage;
#[cfg(target_os = "windows")]
mod windows;

use crate::{files::FileError, scripts::library::ScriptLibrary};
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::SystemTime,
};
use tauri::{State, WebviewWindow};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ShareTarget {
    System,
    Email,
    OpenWith,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(any(target_os = "windows", target_os = "linux")), allow(dead_code))]
pub(super) enum ShareOutcome {
    Requested,
    Cancelled,
    Unknown,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    id: ShareTarget,
    title_key: &'static str,
}
impl Target {
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    fn new(id: ShareTarget) -> Self {
        Self {
            id,
            title_key: match id {
                ShareTarget::System => "app.share_script",
                ShareTarget::Email => "app.script_share_email",
                ShareTarget::OpenWith => "app.script_share_open_with",
            },
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShareRequest {
    id: String,
    version: Option<String>,
    locale: String,
    target: ShareTarget,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareResult {
    status: ShareOutcome,
    file_name: String,
}

struct Inner {
    root: PathBuf,
    file_gate: Mutex<()>,
    active: Mutex<Option<Arc<AtomicBool>>>,
    closed: AtomicBool,
}
#[derive(Clone)]
pub struct ScriptShares(Arc<Inner>);
impl ScriptShares {
    pub fn new(root: PathBuf) -> Self {
        Self(Arc::new(Inner {
            root,
            file_gate: Mutex::new(()),
            active: Mutex::new(None),
            closed: AtomicBool::new(false),
        }))
    }
    pub fn cancel(&self) {
        self.0.closed.store(true, Ordering::SeqCst);
        if let Ok(active) = self.0.active.lock() {
            if let Some(cancel) = &*active {
                cancel.store(true, Ordering::SeqCst);
            }
        }
    }
    pub fn clean_old(&self) {
        if let Ok(_guard) = self.0.file_gate.lock() {
            let _ = storage::cleanup(&self.0.root, SystemTime::now());
        }
    }
    fn begin(&self) -> Result<ShareGuard, FileError> {
        let mut active = self.0.active.lock().map_err(unavailable)?;
        if self.0.closed.load(Ordering::SeqCst) || active.is_some() {
            return Err(unavailable("share already active or window closed"));
        }
        let cancel = Arc::new(AtomicBool::new(false));
        *active = Some(cancel.clone());
        Ok(ShareGuard {
            state: self.clone(),
            cancel,
        })
    }
    fn prepare(
        &self,
        plugin: &crate::scripts::library::StoredPlugin,
    ) -> Result<storage::SharedFile, FileError> {
        let _guard = self.0.file_gate.lock().map_err(unavailable)?;
        storage::prepare(&self.0.root, plugin, SystemTime::now())
    }
}
struct ShareGuard {
    state: ScriptShares,
    cancel: Arc<AtomicBool>,
}
impl Drop for ShareGuard {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::SeqCst);
        if let Ok(mut active) = self.state.0.active.lock() {
            if active
                .as_ref()
                .is_some_and(|current| Arc::ptr_eq(current, &self.cancel))
            {
                *active = None;
            }
        }
    }
}
fn main_window(window: &WebviewWindow) -> Result<(), FileError> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(unavailable("main window required"))
    }
}
fn unavailable(error: impl ToString) -> FileError {
    FileError::new("scriptShareUnavailable", error.to_string())
}

fn target_supported(target: ShareTarget) -> bool {
    #[cfg(target_os = "windows")]
    {
        target == ShareTarget::System
    }
    #[cfg(target_os = "linux")]
    {
        matches!(target, ShareTarget::Email | ShareTarget::OpenWith)
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        let _ = target;
        false
    }
}

#[tauri::command(async)]
pub fn list_script_share_targets(window: WebviewWindow) -> Result<Vec<Target>, FileError> {
    main_window(&window)?;
    #[cfg(target_os = "windows")]
    {
        Ok(if windows::available()? {
            vec![Target::new(ShareTarget::System)]
        } else {
            Vec::new()
        })
    }
    #[cfg(target_os = "linux")]
    {
        Ok(linux::available_actions()?
            .into_iter()
            .map(|action| {
                Target::new(match action {
                    linux::LinuxShareAction::Email => ShareTarget::Email,
                    linux::LinuxShareAction::OpenWith => ShareTarget::OpenWith,
                })
            })
            .collect())
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub async fn share_script_package(
    window: WebviewWindow,
    library: State<'_, ScriptLibrary>,
    shares: State<'_, ScriptShares>,
    request: ShareRequest,
) -> Result<ShareResult, FileError> {
    main_window(&window)?;
    if !target_supported(request.target) {
        return Err(unavailable("share target unavailable on this platform"));
    }
    let guard = shares.begin()?;
    let plugin =
        library.export_snapshot(&request.id, request.version.as_deref(), &request.locale)?;
    let state = shares.inner().clone();
    let prepared = tauri::async_runtime::spawn_blocking(move || state.prepare(&plugin))
        .await
        .map_err(unavailable)??;
    let file_name = prepared.file_name.clone();
    if guard.cancel.load(Ordering::SeqCst) {
        return Ok(ShareResult {
            status: ShareOutcome::Unknown,
            file_name,
        });
    }
    #[cfg(target_os = "windows")]
    let status = windows::share(
        crate::scripts::window::presentation_parent(&window),
        prepared.path.clone(),
        file_name.clone(),
        guard.cancel.clone(),
    )
    .await?;
    #[cfg(target_os = "linux")]
    let status = {
        let cancel = guard.cancel.clone();
        let action = match request.target {
            ShareTarget::Email => linux::LinuxShareAction::Email,
            _ => linux::LinuxShareAction::OpenWith,
        };
        tauri::async_runtime::spawn_blocking(move || {
            linux::share_file(&prepared.file, "", action, &cancel)
        })
        .await
        .map_err(unavailable)??
    };
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    let status = {
        let _ = (&window, &prepared.path, &prepared.file);
        ShareOutcome::Unknown
    };
    // A system response says nothing about delayed recipient reads. All dispatched
    // files survive cancellation/errors/process exit and expire on a later cleanup.
    Ok(ShareResult { status, file_name })
}

#[cfg(test)]
mod tests;
