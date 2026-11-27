//! Bounded, one-at-a-time messages between the registered script window and main.
//! The main window owns all document, execution, clipboard and library decisions.

use super::{changed, unavailable};
use crate::files::FileError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    io::Write,
    sync::{mpsc, Arc, Mutex, MutexGuard},
    time::{Duration, Instant},
};

pub(super) const ACTION_LIMIT: usize = 160 * 1024 * 1024;
pub(super) const FRAME_LIMIT: usize = 192 * 1024 * 1024;
pub(super) const ACTION_WAIT: Duration = Duration::from_secs(150);

const ACTIONS: &[&str] = &[
    "setSource",
    "selectScript",
    "setEnabled",
    "setPinned",
    "setShortcutSlot",
    "openSaveCopy",
    "setSaveName",
    "setSaveSummary",
    "saveCopy",
    "closeSaveCopy",
    "pickPackage",
    "closePackage",
    "confirmPackage",
    "exportPackage",
    "sharePackage",
    "retryShareTargets",
    "openDemo",
    "retryLibrary",
    "cancel",
    "closePanel",
    "runCurrent",
    "runPinnedMenu",
    "runShortcut",
    "readClipboardText",
    "writeClipboardText",
    "flush",
    "quit",
    "demo.close",
    "demo.run",
    "demo.selectDetail",
    "demo.openSample",
    "demo.copyOriginal",
    "demo.copyOutput",
    "demo.fail",
    "generateAIScript",
    "cancelAIScript",
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    pub revision: u64,
    pub state: Value,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ActionRequest {
    pub name: String,
    pub payload: Value,
}

#[derive(Clone, Serialize)]
pub(super) struct ActionEvent {
    pub id: String,
    pub request: ActionRequest,
}

pub(super) fn parse_request(value: Value) -> Result<ActionRequest, FileError> {
    check_size(&value, ACTION_LIMIT)?;
    let request: ActionRequest = serde_json::from_value(value)
        .map_err(|_| unavailable("invalid script window action object"))?;
    if !ACTIONS.contains(&request.name.as_str()) {
        return Err(unavailable("script window action is not permitted"));
    }
    Ok(request)
}

pub(super) fn window_title(value: &Value) -> Option<&str> {
    value
        .get("title")
        .and_then(Value::as_str)
        .filter(|title| title.chars().take(257).count() <= 256)
}

// Count serialized UTF-8 bytes without allocating a second large JSON buffer.
pub(super) fn check_size(value: &Value, limit: usize) -> Result<(), FileError> {
    struct Counter {
        bytes: usize,
        limit: usize,
    }
    impl Write for Counter {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            let total = self
                .bytes
                .checked_add(bytes.len())
                .filter(|total| *total <= self.limit)
                .ok_or_else(|| std::io::Error::other("script window message exceeds limit"))?;
            self.bytes = total;
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    serde_json::to_writer(Counter { bytes: 0, limit }, value)
        .map_err(|_| unavailable("script window message exceeds limit"))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Phase {
    Creating,
    Live,
    Closing,
}

struct Session {
    id: String,
    phase: Phase,
}

struct Pending {
    id: String,
    session: String,
    deadline: Instant,
    sender: mpsc::Sender<Result<Value, FileError>>,
}

struct Inner {
    host_alive: bool,
    session: Option<Session>,
    revision: u64,
    frame: Option<Arc<Frame>>,
    pending: Option<Pending>,
}

impl Default for Inner {
    fn default() -> Self {
        Self {
            host_alive: true,
            session: None,
            revision: 0,
            frame: None,
            pending: None,
        }
    }
}

#[derive(Default)]
pub(super) struct Channel(Mutex<Inner>);

pub(super) type ActionReceiver = mpsc::Receiver<Result<Value, FileError>>;

impl Channel {
    fn lock(&self) -> Result<MutexGuard<'_, Inner>, FileError> {
        self.0
            .lock()
            .map_err(|_| unavailable("script window channel is unavailable"))
    }

    pub(super) fn host_alive(&self) -> Result<(), FileError> {
        if self.lock()?.host_alive {
            Ok(())
        } else {
            Err(changed("main window has closed"))
        }
    }

    pub(super) fn begin_window(&self) -> Result<String, FileError> {
        let mut inner = self.lock()?;
        if !inner.host_alive {
            return Err(changed("main window has closed"));
        }
        reject_pending(&mut inner, "script window was replaced");
        let id = uuid::Uuid::new_v4().to_string();
        inner.session = Some(Session {
            id: id.clone(),
            phase: Phase::Creating,
        });
        Ok(id)
    }

    pub(super) fn activate(&self, id: &str) -> Result<(), FileError> {
        let mut inner = self.lock()?;
        if !inner.host_alive {
            return Err(changed("main window has closed"));
        }
        let session = inner
            .session
            .as_mut()
            .filter(|s| s.id == id && s.phase == Phase::Creating)
            .ok_or_else(|| changed("script window changed while opening"))?;
        session.phase = Phase::Live;
        Ok(())
    }

    pub(super) fn authorize(&self, id: &str, reading: bool) -> Result<(), FileError> {
        let inner = self.lock()?;
        if !inner.host_alive {
            return Err(changed("main window has closed"));
        }
        let valid = inner.session.as_ref().is_some_and(|s| {
            s.id == id && (s.phase == Phase::Live || (reading && s.phase == Phase::Creating))
        });
        if valid {
            Ok(())
        } else {
            Err(changed("script window is no longer registered"))
        }
    }

    pub(super) fn begin_close(&self, id: &str) -> Result<(), FileError> {
        let mut inner = self.lock()?;
        let session = inner
            .session
            .as_mut()
            .filter(|s| s.id == id)
            .ok_or_else(|| changed("script window is no longer registered"))?;
        session.phase = Phase::Closing;
        reject_pending(&mut inner, "script window is closing");
        Ok(())
    }

    pub(super) fn resume(&self, id: &str) {
        if let Ok(mut inner) = self.lock() {
            if inner.host_alive {
                if let Some(session) = inner
                    .session
                    .as_mut()
                    .filter(|s| s.id == id && s.phase == Phase::Closing)
                {
                    session.phase = Phase::Live;
                }
            }
        }
    }

    /// Returns true only for the current generation, to emit closed once.
    pub(super) fn closed_generation(&self, id: &str) -> bool {
        let Ok(mut inner) = self.lock() else {
            return false;
        };
        if inner.session.as_ref().is_none_or(|s| s.id != id) {
            return false;
        }
        inner.session = None;
        reject_pending(&mut inner, "script window has closed");
        true
    }

    pub(super) fn closed(&self) {
        if let Ok(mut inner) = self.lock() {
            inner.session = None;
            reject_pending(&mut inner, "script window has closed");
        }
    }

    pub(super) fn shutdown(&self) {
        if let Ok(mut inner) = self.lock() {
            inner.host_alive = false;
            inner.session = None;
            inner.frame = None;
            reject_pending(&mut inner, "main window has closed");
        }
    }

    pub(super) fn publish(&self, state: Value) -> Result<Arc<Frame>, FileError> {
        if !state.is_object() {
            return Err(unavailable("script window state must be an object"));
        }
        check_size(&state, FRAME_LIMIT)?;
        let mut inner = self.lock()?;
        if !inner.host_alive {
            return Err(changed("main window has closed"));
        }
        let revision = inner
            .revision
            .checked_add(1)
            .ok_or_else(|| changed("script window revision is exhausted"))?;
        let frame = Arc::new(Frame { revision, state });
        inner.revision = revision;
        inner.frame = Some(frame.clone());
        Ok(frame)
    }

    pub(super) fn title(&self) -> Result<Option<String>, FileError> {
        let frame = self.lock()?.frame.clone();
        Ok(frame
            .as_ref()
            .and_then(|frame| window_title(&frame.state))
            .map(str::to_owned))
    }

    pub(super) fn read(&self, id: &str) -> Result<Option<Frame>, FileError> {
        self.authorize(id, true)?;
        let frame = self.lock()?.frame.clone();
        let frame = frame.map(|frame| frame.as_ref().clone());
        self.authorize(id, true)?;
        Ok(frame)
    }

    pub(super) fn begin_action(
        &self,
        session: &str,
    ) -> Result<(String, ActionReceiver), FileError> {
        self.begin_action_at(session, Instant::now() + ACTION_WAIT)
    }

    pub(super) fn deadline(&self, id: &str) -> Result<Instant, FileError> {
        self.lock()?
            .pending
            .as_ref()
            .filter(|pending| pending.id == id)
            .map(|pending| pending.deadline)
            .ok_or_else(|| changed("script window action is no longer pending"))
    }

    pub(super) fn begin_action_at(
        &self,
        session: &str,
        deadline: Instant,
    ) -> Result<(String, ActionReceiver), FileError> {
        let mut inner = self.lock()?;
        if !inner.host_alive
            || !inner
                .session
                .as_ref()
                .is_some_and(|s| s.id == session && s.phase == Phase::Live)
        {
            return Err(changed("script window is no longer registered"));
        }
        if inner
            .pending
            .as_ref()
            .is_some_and(|pending| pending.deadline <= Instant::now())
        {
            reject_pending(&mut inner, "script window action timed out");
        }
        if inner.pending.is_some() {
            return Err(unavailable("a script window action is already pending"));
        }
        let id = uuid::Uuid::new_v4().to_string();
        let (sender, receiver) = mpsc::channel();
        inner.pending = Some(Pending {
            id: id.clone(),
            session: session.to_owned(),
            deadline,
            sender,
        });
        Ok((id, receiver))
    }

    pub(super) fn finish(&self, id: &str, response: Value) -> Result<(), FileError> {
        check_size(&response, ACTION_LIMIT)?;
        let mut inner = self.lock()?;
        let pending = inner
            .pending
            .as_ref()
            .filter(|p| p.id == id)
            .ok_or_else(|| changed("script window action is no longer pending"))?;
        if pending.deadline <= Instant::now() {
            reject_pending(&mut inner, "script window action timed out");
            return Err(changed("script window action timed out"));
        }
        if !inner.host_alive
            || !inner
                .session
                .as_ref()
                .is_some_and(|s| s.id == pending.session && s.phase == Phase::Live)
        {
            reject_pending(&mut inner, "script window changed during action");
            return Err(changed("script window changed during action"));
        }
        let pending = inner
            .pending
            .take()
            .expect("pending action was just checked");
        pending
            .sender
            .send(Ok(response))
            .map_err(|_| changed("script window stopped waiting"))
    }

    pub(super) fn abandon(&self, id: &str) {
        if let Ok(mut inner) = self.lock() {
            if inner.pending.as_ref().is_some_and(|p| p.id == id) {
                reject_pending(&mut inner, "script window stopped waiting");
            }
        }
    }
}

fn reject_pending(inner: &mut Inner, detail: &'static str) {
    if let Some(pending) = inner.pending.take() {
        let _ = pending.sender.send(Err(changed(detail)));
    }
}

pub(super) struct ActionLease {
    pub channel: Arc<Channel>,
    pub id: String,
}

impl Drop for ActionLease {
    fn drop(&mut self) {
        self.channel.abandon(&self.id);
    }
}
