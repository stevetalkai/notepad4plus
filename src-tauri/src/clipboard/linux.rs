use super::{
    linux_data::{self, DisplayBackend, OperationLease, UTF8_FORMAT},
    linux_reply::{receive, Reply},
    storage::{self, Snapshot},
    text_formats, ClipboardError, ClipboardText, BLOCK_FORMAT, LEGACY_FORMAT, MAX_CLIPBOARD_BYTES,
};
use gtk::{
    gdk, glib, glib::translate::ToGlibPtr, prelude::*, ApplicationWindow, Clipboard, TargetEntry,
    TargetFlags,
};
use std::{
    cell::{Cell, RefCell},
    ptr,
    rc::Rc,
};
use tauri::{async_runtime::channel, WebviewWindow};

type Result<T> = std::result::Result<T, ClipboardError>;

fn read_error() -> ClipboardError {
    ClipboardError::new("clipboardRead", "could not read clipboard data")
}

fn changed_error() -> ClipboardError {
    ClipboardError::new("clipboardChanged", "clipboard changed during the operation")
}

fn check_focus(window: &ApplicationWindow) -> Result<()> {
    if !window.is_active() || !window.is_visible() {
        return Err(ClipboardError::new(
            "clipboardUnavailable",
            "clipboard access requires the active main window",
        ));
    }
    Ok(())
}

pub(super) async fn execute(
    window: WebviewWindow,
    request: Option<ClipboardText>,
    lease: OperationLease,
) -> Result<ClipboardText> {
    let (sender, mut receiver) = channel(1);
    let main_window = window.clone();
    window
        .run_on_main_thread(move || {
            glib::MainContext::default().spawn_local(async move {
                let writing = request.is_some();
                let result = match main_window.gtk_window() {
                    Ok(window) => perform(window, request, lease).await,
                    Err(_) => Err(ClipboardError::new(
                        "clipboardUnavailable",
                        "the main GTK window is unavailable",
                    )),
                };
                let result = result.map_err(|error| {
                    if writing && error.code == "clipboardRead" {
                        ClipboardError::new("clipboardWrite", "could not verify clipboard write")
                    } else {
                        error
                    }
                });
                let _ = sender.try_send(result);
            });
        })
        .map_err(|_| {
            ClipboardError::new(
                "clipboardUnavailable",
                "could not schedule clipboard access",
            )
        })?;
    receiver.recv().await.ok_or_else(|| {
        ClipboardError::new(
            "clipboardUnavailable",
            "clipboard operation did not complete",
        )
    })?
}

struct SelectionMonitor {
    clipboard: Clipboard,
    handler: Option<glib::SignalHandlerId>,
    generation: Rc<Cell<u64>>,
    waiting: Rc<RefCell<Option<Reply<()>>>>,
}

impl SelectionMonitor {
    fn new(clipboard: &Clipboard) -> Self {
        let generation = Rc::new(Cell::new(0_u64));
        let waiting: Rc<RefCell<Option<Reply<()>>>> = Rc::new(RefCell::new(None));
        let count = generation.clone();
        let pending = waiting.clone();
        // gtk-rs 0.18 omits the typed owner-change binding. Connecting this
        // documented signal through GObject requires no additional native API.
        let handler = clipboard.connect_local("owner-change", false, move |_| {
            count.set(count.get().wrapping_add(1));
            if let Some(reply) = pending.borrow_mut().take() {
                reply.complete(Ok(()));
            }
            None
        });
        Self {
            clipboard: clipboard.clone(),
            handler: Some(handler),
            generation,
            waiting,
        }
    }

    fn check(&self, window: &ApplicationWindow, generation: u64) -> Result<()> {
        check_focus(window)?;
        if self.generation.get() != generation {
            return Err(changed_error());
        }
        Ok(())
    }
}

impl Drop for SelectionMonitor {
    fn drop(&mut self) {
        if let Some(handler) = self.handler.take() {
            self.clipboard.disconnect(handler);
        }
        if let Some(reply) = self.waiting.borrow_mut().take() {
            reply.complete(Err(changed_error()));
        }
    }
}

async fn perform(
    window: ApplicationWindow,
    request: Option<ClipboardText>,
    lease: OperationLease,
) -> Result<ClipboardText> {
    check_focus(&window)?;
    let display = gtk::prelude::WidgetExt::display(&window);
    let backend = DisplayBackend::from_type_name(display.type_().name())?;
    let clipboard = Clipboard::for_display(&display, &gdk::SELECTION_CLIPBOARD);
    let monitor = SelectionMonitor::new(&clipboard);

    if let Some(request) = request {
        let data = linux_data::offered_data(&request)?;
        let targets: Vec<_> = data
            .iter()
            .enumerate()
            .map(|(index, item)| TargetEntry::new(item.format, TargetFlags::empty(), index as u32))
            .collect();
        let waiting = if backend == DisplayBackend::Wayland {
            let (reply, receiver) = Reply::new("clipboardWrite");
            *monitor.waiting.borrow_mut() = Some(reply);
            Some(receiver)
        } else {
            None
        };
        if !clipboard.set_with_data(&targets, move |_, selection, info| {
            if let Some(item) = data.get(info as usize) {
                selection.set(&gdk::Atom::intern(item.format), 8, &item.bytes);
            }
        }) {
            return Err(ClipboardError::new(
                "clipboardWrite",
                "could not set clipboard data",
            ));
        }
        display.flush();
        if let Some(waiting) = waiting {
            // Wayland GTK's set_with_data returns before compositor acceptance.
            // Wait for its selection event before checking the actual offer.
            receive(waiting).await?;
        }
        let generation = monitor.generation.get();
        monitor.check(&window, generation)?;
        let snapshot = if backend == DisplayBackend::Wayland {
            // GTK normally reads its own selection through a local fast path.
            // GDK's raw conversion reads the compositor's offer instead.
            let first = offered_snapshot(&window, &lease).await?;
            monitor.check(&window, generation)?;
            let second = offered_snapshot(&window, &lease).await?;
            if first != second {
                return Err(changed_error());
            }
            first
        } else {
            stable_snapshot(&clipboard, &window, &monitor, backend).await?
        };
        monitor.check(&window, generation)?;
        storage::verify_write(&snapshot, &request)?;
        Ok(request)
    } else {
        let snapshot = stable_snapshot(&clipboard, &window, &monitor, backend).await?;
        storage::read_snapshot(snapshot)
    }
}

async fn gtk_contents(clipboard: &Clipboard, format: &str, maximum: usize) -> Result<Vec<u8>> {
    let (reply, receiver) = Reply::new("clipboardRead");
    clipboard.request_contents(&gdk::Atom::intern(format), move |_, selection| {
        let result =
            linux_data::check_transfer_length(selection.length(), maximum).and_then(|_| {
                if selection.format() != 8 {
                    return Err(read_error());
                }
                // Check length before gtk-rs copies the already received data.
                Ok(selection.data())
            });
        reply.complete(result);
    });
    receive(receiver).await
}

async fn gtk_formats(clipboard: &Clipboard) -> Result<Vec<String>> {
    let (reply, receiver) = Reply::new("clipboardRead");
    clipboard.request_contents(&gdk::Atom::intern("TARGETS"), move |_, selection| {
        let result = if selection.length() < 0 {
            Ok(Vec::new())
        } else {
            linux_data::check_transfer_length(selection.length(), 64 * 1024).and_then(|_| {
                selection
                    .targets()
                    .map(|targets| {
                        targets
                            .into_iter()
                            .map(|atom| atom.name().to_string())
                            .collect()
                    })
                    .ok_or_else(read_error)
            })
        };
        reply.complete(result);
    });
    receive(receiver).await
}

async fn gtk_snapshot(clipboard: &Clipboard, backend: DisplayBackend) -> Result<Snapshot> {
    let formats = gtk_formats(clipboard).await?;
    let text = if let Some((format, encoding)) =
        text_formats::select(&formats, backend == DisplayBackend::X11)
    {
        Some(text_formats::decode(
            gtk_contents(clipboard, format, MAX_CLIPBOARD_BYTES).await?,
            encoding,
        )?)
    } else {
        None
    };
    let marker = |format| formats.iter().any(|name| name == format);
    let legacy = if marker(LEGACY_FORMAT) {
        Some(linux_data::marker_result(
            gtk_contents(clipboard, LEGACY_FORMAT, 1024).await,
        )?)
    } else {
        None
    };
    let block = if marker(BLOCK_FORMAT) {
        Some(linux_data::marker_result(
            gtk_contents(clipboard, BLOCK_FORMAT, 1024).await,
        )?)
    } else {
        None
    };
    Ok(Snapshot {
        text,
        legacy,
        block,
    })
}

async fn stable_snapshot(
    clipboard: &Clipboard,
    window: &ApplicationWindow,
    monitor: &SelectionMonitor,
    backend: DisplayBackend,
) -> Result<Snapshot> {
    let generation = monitor.generation.get();
    let first = gtk_snapshot(clipboard, backend).await?;
    monitor.check(window, generation)?;
    let second = gtk_snapshot(clipboard, backend).await?;
    monitor.check(window, generation)?;
    if first != second {
        return Err(changed_error());
    }
    Ok(first)
}

async fn offered_snapshot(window: &ApplicationWindow, lease: &OperationLease) -> Result<Snapshot> {
    let bytes = raw_contents(window, UTF8_FORMAT, MAX_CLIPBOARD_BYTES, lease.clone()).await?;
    let text = bytes
        .map(|bytes| text_formats::decode(bytes, text_formats::TextEncoding::Utf8))
        .transpose()?;
    let legacy = raw_contents(window, LEGACY_FORMAT, 1024, lease.clone()).await?;
    let block = raw_contents(window, BLOCK_FORMAT, 1024, lease.clone()).await?;
    Ok(Snapshot {
        text,
        legacy,
        block,
    })
}

async fn raw_contents(
    window: &ApplicationWindow,
    format: &'static str,
    maximum: usize,
    lease: OperationLease,
) -> Result<Option<Vec<u8>>> {
    let requestor = window.window().ok_or_else(read_error)?;
    let target = gdk::Atom::intern(format);
    let handler = Rc::new(RefCell::new(None));
    let handler_slot = handler.clone();
    let (reply, receiver) = Reply::new("clipboardWrite");
    let weak_window = window.downgrade();
    let request_window = requestor.clone();
    let id = window.connect_selection_notify_event(move |_, event| {
        if event.selection() != gdk::SELECTION_CLIPBOARD || event.target() != target {
            return glib::Propagation::Proceed;
        }
        // Keep the operation reserved until this response, even after timeout.
        // GTK requests use their own widget, so they cannot match this window.
        debug_assert!(lease.is_active());
        let result = if event.property() == gdk::NONE {
            Ok(None)
        } else {
            let result = selection_property(&request_window, target, maximum);
            if target == gdk::Atom::intern(LEGACY_FORMAT)
                || target == gdk::Atom::intern(BLOCK_FORMAT)
            {
                linux_data::marker_result(result).map(Some)
            } else {
                result.map(Some)
            }
        };
        reply.complete(result);
        if let (Some(window), Some(handler)) =
            (weak_window.upgrade(), handler_slot.borrow_mut().take())
        {
            window.disconnect(handler);
        }
        glib::Propagation::Stop
    });
    *handler.borrow_mut() = Some(id);
    gdk::selection_convert(
        &requestor,
        &gdk::SELECTION_CLIPBOARD,
        &target,
        gdk::ffi::GDK_CURRENT_TIME as u32,
    );
    requestor.display().flush();
    let result = receive(receiver).await;
    if handler.borrow().is_some() {
        // Wayland removes this requestor even while its pipe is unfinished.
        // Passing no data pointer avoids copying a potentially large partial
        // response. Future completion then has no requestor to notify.
        unsafe {
            gdk::ffi::gdk_selection_property_get(
                requestor.to_glib_none().0,
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null_mut(),
            );
        }
        // Native events use the default priority; this lower-priority idle
        // runs after notifications that were already queued at the timeout.
        // Keep the handler and its operation lease until those are consumed.
        let weak = window.downgrade();
        glib::idle_add_local_once(move || {
            if let (Some(window), Some(handler)) = (weak.upgrade(), handler.borrow_mut().take()) {
                window.disconnect(handler);
            }
        });
    }
    result
}

fn selection_property(window: &gdk::Window, target: gdk::Atom, maximum: usize) -> Result<Vec<u8>> {
    let mut bytes = ptr::null_mut();
    let mut data_type = ptr::null_mut();
    let mut format = 0;
    // GDK allocates this response with g_malloc. Keep ownership in a guard so
    // every validation failure frees it, and check the length before copying.
    let length = unsafe {
        gdk::ffi::gdk_selection_property_get(
            window.to_glib_none().0,
            &mut bytes,
            &mut data_type,
            &mut format,
        )
    };
    struct Buffer(*mut u8);
    impl Drop for Buffer {
        fn drop(&mut self) {
            unsafe { glib::ffi::g_free(self.0.cast()) }
        }
    }
    let buffer = Buffer(bytes);
    let length = linux_data::check_transfer_length(length, maximum)?;
    if format != 8 || data_type != target.to_glib_none().0 || (length > 0 && buffer.0.is_null()) {
        return Err(read_error());
    }
    if length == 0 {
        return Ok(Vec::new());
    }
    // The non-null GDK allocation contains at least `length` bytes.
    Ok(unsafe { std::slice::from_raw_parts(buffer.0, length) }.to_vec())
}
