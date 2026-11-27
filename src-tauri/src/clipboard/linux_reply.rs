use super::ClipboardError;
use gtk::glib::{self, SourceId};
use std::{cell::RefCell, rc::Rc, time::Duration};
use tauri::async_runtime::{channel, Receiver, Sender};

type Result<T> = std::result::Result<T, ClipboardError>;

struct ReplyState<T> {
    sender: Option<Sender<Result<T>>>,
    timer: Option<SourceId>,
}

pub(super) struct Reply<T>(Rc<RefCell<ReplyState<T>>>);

impl<T> Clone for Reply<T> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

impl<T: 'static> Reply<T> {
    pub fn new(code: &'static str) -> (Self, Receiver<Result<T>>) {
        let (sender, receiver) = channel(1);
        let reply = Self(Rc::new(RefCell::new(ReplyState {
            sender: Some(sender),
            timer: None,
        })));
        let timed = reply.clone();
        let timer = glib::timeout_add_local_once(Duration::from_secs(5), move || {
            // This source is already being removed by GLib.
            timed.0.borrow_mut().timer.take();
            timed.complete(Err(ClipboardError::new(
                code,
                "clipboard transfer timed out",
            )));
        });
        reply.0.borrow_mut().timer = Some(timer);
        (reply, receiver)
    }

    pub fn complete(&self, result: Result<T>) {
        let mut state = self.0.borrow_mut();
        if let Some(timer) = state.timer.take() {
            timer.remove();
        }
        if let Some(sender) = state.sender.take() {
            let _ = sender.try_send(result);
        }
    }
}

pub(super) async fn receive<T>(mut receiver: Receiver<Result<T>>) -> Result<T> {
    receiver.recv().await.ok_or_else(|| {
        ClipboardError::new("clipboardUnavailable", "clipboard callback is unavailable")
    })?
}
