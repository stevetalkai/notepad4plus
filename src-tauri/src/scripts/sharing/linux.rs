//! Linux has no general system share picker. These two portals request an
//! email composer or an application chooser; neither proves anything was sent.
//! Official contracts: https://flatpak.github.io/xdg-desktop-portal/docs/
//! doc-org.freedesktop.portal.{Email,OpenURI,Request}.html

use super::ShareOutcome;
use crate::files::FileError;
use gio::prelude::*;
use glib::{variant::Handle, variant::ObjectPath, variant::ToVariant};
use gtk::{gio, glib};
use std::{
    cell::{Cell, RefCell},
    collections::VecDeque,
    fs::File,
    os::fd::AsRawFd,
    rc::Rc,
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

const PORTAL: &str = "org.freedesktop.portal.Desktop";
const DESKTOP: &str = "/org/freedesktop/portal/desktop";
const REQUEST: &str = "org.freedesktop.portal.Request";
const REQUEST_PREFIX: &str = "/org/freedesktop/portal/desktop/request/";
const BUS: &str = "org.freedesktop.DBus";
const BUS_PATH: &str = "/org/freedesktop/DBus";
const SHARE_TIMEOUT: Duration = Duration::from_secs(120);
const CAPABILITY_TIMEOUT: Duration = Duration::from_secs(5);
const POLL_INTERVAL: Duration = Duration::from_millis(10);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum LinuxShareAction {
    Email,
    OpenWith,
}

impl LinuxShareAction {
    fn interface(self) -> &'static str {
        match self {
            Self::Email => "org.freedesktop.portal.Email",
            Self::OpenWith => "org.freedesktop.portal.OpenURI",
        }
    }

    fn minimum_version(self) -> u32 {
        // Email v2 documents attachment_fds; OpenURI v3 introduced ask=true.
        match self {
            Self::Email => 2,
            Self::OpenWith => 3,
        }
    }
}

/// Query interfaces only. No ComposeEmail/OpenFile request, chooser, or package
/// is created. The complete query shares a five-second deadline.
pub(super) fn available_actions() -> Result<Vec<LinuxShareAction>, FileError> {
    let context = glib::MainContext::new();
    let cancel = AtomicBool::new(false);
    let waiter = Waiter {
        context: &context,
        cancel: &cancel,
        deadline: Instant::now() + CAPABILITY_TIMEOUT,
    };
    context
        .with_thread_default(|| {
            let (connection, owner) = connect_portal(&waiter).map_err(setup_error)?;
            let mut actions = Vec::new();
            for action in [LinuxShareAction::Email, LinuxShareAction::OpenWith] {
                match interface_version(&waiter, &connection, &owner, action) {
                    Ok(version) if version >= action.minimum_version() => actions.push(action),
                    Ok(_) | Err(SetupFailure::Error(_)) => {}
                    Err(SetupFailure::Stopped(_)) if !actions.is_empty() => break,
                    Err(error) => return Err(setup_error(error)),
                }
            }
            Ok(actions)
        })
        .map_err(unavailable)?
}

/// Call from a blocking worker, with the safely opened, read-only temporary
/// package. The caller keeps its path alive after any handoff, including Unknown.
/// Empty parent_window is allowed by the portal specification. A real Wayland
/// parent requires an exported xdg_foreign handle, not a native pointer or ID.
pub(super) fn share_file(
    file: &File,
    parent_window: &str,
    action: LinuxShareAction,
    cancel: &AtomicBool,
) -> Result<ShareOutcome, FileError> {
    if cancel.load(Ordering::Acquire) {
        return Ok(ShareOutcome::Cancelled);
    }
    if parent_window.contains('\0') || parent_window.len() > 4096 {
        return Err(unavailable("invalid portal parent window"));
    }
    if !file.metadata().map_err(failed)?.is_file() {
        return Err(failed("share attachment must be a regular file"));
    }
    // Passing a writable descriptor would give the receiver unnecessary access.
    let flags = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETFL) };
    if flags < 0 || flags & libc::O_ACCMODE != libc::O_RDONLY || flags & libc::O_PATH != 0 {
        return Err(failed("share attachment must be opened read-only"));
    }
    let context = glib::MainContext::new();
    let waiter = Waiter {
        context: &context,
        cancel,
        deadline: Instant::now() + SHARE_TIMEOUT,
    };
    context
        .with_thread_default(|| share_in_context(file, parent_window, action, &waiter))
        .map_err(unavailable)?
}

#[derive(Clone, Copy)]
enum Stop {
    Cancelled,
    Timeout,
}

struct Waiter<'a> {
    context: &'a glib::MainContext,
    cancel: &'a AtomicBool,
    deadline: Instant,
}

impl Waiter<'_> {
    fn stop(&self) -> Option<Stop> {
        if self.cancel.load(Ordering::Acquire) {
            Some(Stop::Cancelled)
        } else if Instant::now() >= self.deadline {
            Some(Stop::Timeout)
        } else {
            None
        }
    }

    fn pump(&self) {
        // Bound each iteration even if other callers share the session bus.
        for _ in 0..64 {
            if !self.context.iteration(false) {
                break;
            }
        }
    }

    fn timeout_millis(&self) -> i32 {
        self.deadline
            .saturating_duration_since(Instant::now())
            .as_millis()
            .clamp(1, i32::MAX as u128) as i32
    }

    fn wait<T>(
        &self,
        result: &RefCell<Option<T>>,
        cancellable: &gio::Cancellable,
    ) -> (T, Option<Stop>) {
        let mut stopped = None;
        loop {
            if stopped.is_none() {
                stopped = self.stop();
                if stopped.is_some() {
                    cancellable.cancel();
                }
            }
            self.pump();
            if let Some(value) = result.borrow_mut().take() {
                return (value, stopped.or_else(|| self.stop()));
            }
            // GCancellable completes the async callback too. Drain it on this
            // same context before returning, rather than leaving a thread-bound
            // callback attached to a context whose worker has already exited.
            thread::sleep(POLL_INTERVAL);
        }
    }

    fn call(
        &self,
        connection: &gio::DBusConnection,
        destination: &str,
        path: &str,
        interface: &str,
        method: &str,
        parameters: &glib::Variant,
    ) -> Result<glib::Variant, SetupFailure> {
        if let Some(stop) = self.stop() {
            return Err(SetupFailure::Stopped(stop));
        }
        let result = Rc::new(RefCell::new(None));
        let response = result.clone();
        let cancellable = gio::Cancellable::new();
        connection.call(
            Some(destination),
            path,
            interface,
            method,
            Some(parameters),
            None,
            gio::DBusCallFlags::NONE,
            self.timeout_millis(),
            Some(&cancellable),
            move |value| *response.borrow_mut() = Some(value),
        );
        let (value, stop) = self.wait(&result, &cancellable);
        if let Some(stop) = stop {
            return Err(SetupFailure::Stopped(stop));
        }
        value.map_err(|error| {
            if is_timeout(&error) {
                SetupFailure::Stopped(Stop::Timeout)
            } else {
                SetupFailure::Error(unavailable(error))
            }
        })
    }
}

enum SetupFailure {
    Stopped(Stop),
    Error(FileError),
}

fn share_in_context(
    file: &File,
    parent: &str,
    action: LinuxShareAction,
    waiter: &Waiter<'_>,
) -> Result<ShareOutcome, FileError> {
    let setup = connect_portal(waiter).and_then(|(connection, owner)| {
        let version = interface_version(waiter, &connection, &owner, action)?;
        if version < action.minimum_version() {
            return Err(SetupFailure::Error(unavailable(
                "portal interface lacks attachment or chooser support",
            )));
        }
        Ok((connection, owner))
    });
    match setup {
        Ok((connection, owner)) => request_share(file, parent, action, waiter, &connection, &owner),
        Err(SetupFailure::Stopped(Stop::Cancelled)) => Ok(ShareOutcome::Cancelled),
        Err(SetupFailure::Stopped(Stop::Timeout)) => Ok(ShareOutcome::Unknown),
        Err(SetupFailure::Error(error)) => Err(error),
    }
}

fn connect_portal(waiter: &Waiter<'_>) -> Result<(gio::DBusConnection, String), SetupFailure> {
    let result = Rc::new(RefCell::new(None));
    let response = result.clone();
    let cancellable = gio::Cancellable::new();
    gio::bus_get(gio::BusType::Session, Some(&cancellable), move |value| {
        *response.borrow_mut() = Some(value);
    });
    let (connection, stop) = waiter.wait(&result, &cancellable);
    if let Some(stop) = stop {
        return Err(SetupFailure::Stopped(stop));
    }
    let connection = connection.map_err(|error| SetupFailure::Error(unavailable(error)))?;
    if !connection
        .capabilities()
        .contains(gio::DBusCapabilityFlags::UNIX_FD_PASSING)
    {
        return Err(SetupFailure::Error(unavailable(
            "session bus cannot pass file descriptors",
        )));
    }
    waiter.call(
        &connection,
        BUS,
        BUS_PATH,
        BUS,
        "StartServiceByName",
        &(PORTAL, 0u32).to_variant(),
    )?;
    let owner = waiter
        .call(
            &connection,
            BUS,
            BUS_PATH,
            BUS,
            "GetNameOwner",
            &(PORTAL,).to_variant(),
        )?
        .get::<(String,)>()
        .map(|value| value.0)
        .filter(|value| gio::dbus_is_unique_name(value))
        .ok_or_else(|| SetupFailure::Error(unavailable("portal has no valid bus owner")))?;
    // Address the captured owner, not a replacement process that acquires the
    // same well-known name while the chooser is visible.
    Ok((connection, owner))
}

fn interface_version(
    waiter: &Waiter<'_>,
    connection: &gio::DBusConnection,
    owner: &str,
    action: LinuxShareAction,
) -> Result<u32, SetupFailure> {
    waiter
        .call(
            connection,
            owner,
            DESKTOP,
            "org.freedesktop.DBus.Properties",
            "Get",
            &(action.interface(), "version").to_variant(),
        )?
        .get::<(glib::Variant,)>()
        .and_then(|value| value.0.get::<u32>())
        .ok_or_else(|| SetupFailure::Error(unavailable("portal interface version is invalid")))
}

fn setup_error(error: SetupFailure) -> FileError {
    match error {
        SetupFailure::Error(error) => error,
        SetupFailure::Stopped(_) => unavailable("portal capability query did not finish"),
    }
}

struct PortalSignals<'a> {
    connection: &'a gio::DBusConnection,
    context: &'a glib::MainContext,
    ids: Vec<gio::SignalSubscriptionId>,
    responses: Rc<RefCell<VecDeque<(String, Option<u32>)>>>,
    owner_lost: Rc<Cell<bool>>,
}

impl<'a> PortalSignals<'a> {
    fn new(
        connection: &'a gio::DBusConnection,
        context: &'a glib::MainContext,
        owner: &str,
    ) -> Self {
        let responses = Rc::new(RefCell::new(VecDeque::new()));
        let response_queue = responses.clone();
        // Subscribe before the method call, retaining a bounded early-response
        // queue. This also handles old portals returning an unexpected handle.
        let response_id = connection.signal_subscribe(
            Some(owner),
            Some(REQUEST),
            Some("Response"),
            None,
            None,
            gio::DBusSignalFlags::NONE,
            move |_, _, path, _, _, parameters| {
                if path.starts_with(REQUEST_PREFIX) && path.len() <= 512 {
                    let code = parse_response(parameters);
                    let mut queue = response_queue.borrow_mut();
                    if queue.len() == 32 {
                        queue.pop_front();
                    }
                    queue.push_back((path.to_owned(), code));
                }
            },
        );
        let owner_lost = Rc::new(Cell::new(false));
        let lost = owner_lost.clone();
        let expected_owner = owner.to_owned();
        let owner_id = connection.signal_subscribe(
            Some(BUS),
            Some(BUS),
            Some("NameOwnerChanged"),
            Some(BUS_PATH),
            Some(PORTAL),
            gio::DBusSignalFlags::NONE,
            move |_, _, _, _, _, parameters| {
                if let Some((_, old, new)) = parameters.get::<(String, String, String)>() {
                    if old == expected_owner && new != expected_owner {
                        lost.set(true);
                    }
                }
            },
        );
        Self {
            connection,
            context,
            ids: vec![response_id, owner_id],
            responses,
            owner_lost,
        }
    }

    fn response(&self, handle: &str) -> Option<Option<u32>> {
        let mut queue = self.responses.borrow_mut();
        let index = queue.iter().position(|value| value.0 == handle)?;
        queue.remove(index).map(|value| value.1)
    }
}

impl Drop for PortalSignals<'_> {
    fn drop(&mut self) {
        for id in self.ids.drain(..) {
            self.connection.signal_unsubscribe(id);
        }
        // Let GLib release callbacks in the context where they were installed.
        for _ in 0..64 {
            if !self.context.iteration(false) {
                break;
            }
        }
    }
}

fn request_share(
    file: &File,
    parent: &str,
    action: LinuxShareAction,
    waiter: &Waiter<'_>,
    connection: &gio::DBusConnection,
    owner: &str,
) -> Result<ShareOutcome, FileError> {
    if let Some(stop) = waiter.stop() {
        return Ok(before_handoff(stop));
    }
    let sender = connection
        .unique_name()
        .ok_or_else(|| unavailable("session bus has no unique name"))?;
    let token = format!("notepad_script_{}", uuid::Uuid::new_v4().simple());
    let mut handle = format!(
        "{REQUEST_PREFIX}{}/{token}",
        sender.trim_start_matches(':').replace('.', "_")
    );
    let signals = PortalSignals::new(connection, waiter.context, owner);
    let fds = gio::UnixFDList::new();
    let fd_index = fds.append(file.as_raw_fd()).map_err(failed)?;
    let parameters = request_parameters(parent, action, &token, fd_index);
    let result = Rc::new(RefCell::new(None));
    let response = result.clone();
    let cancellable = gio::Cancellable::new();
    // gio 0.18's call_with_unix_fd_list wrapper assumes the reply also has an
    // FD list. Portal replies normally have none. A DBusMessage preserves the
    // outgoing real FD list without constructing a non-null return FD wrapper.
    let message = gio::DBusMessage::new_method_call(
        Some(owner),
        DESKTOP,
        Some(action.interface()),
        match action {
            LinuxShareAction::Email => "ComposeEmail",
            LinuxShareAction::OpenWith => "OpenFile",
        },
    );
    message.set_body(&parameters);
    message.set_unix_fd_list(Some(&fds));
    connection.send_message_with_reply(
        &message,
        gio::DBusSendMessageFlags::NONE,
        waiter.timeout_millis(),
        Some(&cancellable),
        move |value| *response.borrow_mut() = Some(value),
    );
    let (reply, stop) = waiter.wait(&result, &cancellable);
    // Capture an actual legacy handle even if cancellation raced with its reply.
    let returned_handle = reply
        .as_ref()
        .ok()
        .filter(|value| value.message_type() == gio::DBusMessageType::MethodReturn)
        .and_then(|value| value.body())
        .and_then(|value| parse_handle(&value));
    if let Some(actual) = &returned_handle {
        handle.clone_from(actual);
    }
    if let Some(stop) = stop {
        return Ok(stop_request(connection, owner, &handle, stop));
    }
    let reply = match reply {
        Ok(reply) => reply,
        Err(_) => {
            // Once the file-bearing message was sent, a transport failure does
            // not prove the desktop failed to receive it.
            close_request(connection, owner, &handle);
            return Ok(ShareOutcome::Unknown);
        }
    };
    // Do not use gio 0.18's to_gerror(): its generated assertion treats the C
    // boolean as success, although GIO defines TRUE as "error was set".
    if reply.message_type() == gio::DBusMessageType::Error {
        let name = reply.error_name();
        if timeout_name(name.as_deref())
            || name.as_deref() == Some("org.freedesktop.DBus.Error.Disconnected")
            || name.is_none()
        {
            close_request(connection, owner, &handle);
            return Ok(ShareOutcome::Unknown);
        }
        let detail = name.as_deref().unwrap_or("invalid portal error reply");
        return Err(match detail {
            "org.freedesktop.DBus.Error.UnknownMethod"
            | "org.freedesktop.DBus.Error.UnknownInterface"
            | "org.freedesktop.DBus.Error.ServiceUnknown"
            | "org.freedesktop.DBus.Error.NameHasNoOwner"
            | "org.freedesktop.DBus.Error.NotSupported"
            | "org.freedesktop.portal.Error.NotFound" => unavailable(detail),
            _ => failed(detail),
        });
    }
    if returned_handle.is_none() {
        close_request(connection, owner, &handle);
        return Ok(ShareOutcome::Unknown);
    }
    loop {
        waiter.pump();
        if let Some(stop) = waiter.stop() {
            return Ok(stop_request(connection, owner, &handle, stop));
        }
        if let Some(code) = signals.response(&handle) {
            return response_outcome(code);
        }
        if connection.is_closed() || signals.owner_lost.get() {
            return Ok(ShareOutcome::Unknown);
        }
        thread::sleep(POLL_INTERVAL);
    }
}

fn request_parameters(
    parent: &str,
    action: LinuxShareAction,
    token: &str,
    fd_index: i32,
) -> glib::Variant {
    let options = glib::VariantDict::new(None);
    options.insert("handle_token", token);
    match action {
        LinuxShareAction::Email => {
            options.insert_value("attachment_fds", &vec![Handle(fd_index)].to_variant());
            glib::Variant::tuple_from_iter([parent.to_variant(), options.end()])
        }
        LinuxShareAction::OpenWith => {
            options.insert("ask", true);
            options.insert("writable", false);
            glib::Variant::tuple_from_iter([
                parent.to_variant(),
                Handle(fd_index).to_variant(),
                options.end(),
            ])
        }
    }
}

fn parse_handle(value: &glib::Variant) -> Option<String> {
    value
        .get::<(ObjectPath,)>()
        .map(|value| String::from(value.0))
        .filter(|path| path.starts_with(REQUEST_PREFIX) && path.len() <= 512)
}

fn parse_response(value: &glib::Variant) -> Option<u32> {
    // No need to retain potentially large, unused backend result dictionaries.
    if value.type_().as_str() != "(ua{sv})" {
        return None;
    }
    value.child_value(0).get::<u32>()
}

fn response_outcome(code: Option<u32>) -> Result<ShareOutcome, FileError> {
    match code {
        Some(0) => Ok(ShareOutcome::Requested),
        Some(1) => Ok(ShareOutcome::Cancelled),
        Some(2) => Err(failed("desktop portal did not complete the request")),
        _ => Ok(ShareOutcome::Unknown),
    }
}

fn before_handoff(stop: Stop) -> ShareOutcome {
    match stop {
        Stop::Cancelled => ShareOutcome::Cancelled,
        Stop::Timeout => ShareOutcome::Unknown,
    }
}

fn stop_request(
    connection: &gio::DBusConnection,
    owner: &str,
    handle: &str,
    stop: Stop,
) -> ShareOutcome {
    let closed = close_request(connection, owner, handle);
    match stop {
        Stop::Cancelled if closed => ShareOutcome::Cancelled,
        _ => ShareOutcome::Unknown,
    }
}

fn close_request(connection: &gio::DBusConnection, owner: &str, handle: &str) -> bool {
    // Close ends interaction without a Response signal. It cannot recall an
    // attachment already received by another application; the caller retains it.
    connection
        .call_sync(
            Some(owner),
            handle,
            REQUEST,
            "Close",
            Some(&().to_variant()),
            Some(glib::VariantTy::UNIT),
            gio::DBusCallFlags::NONE,
            1000,
            gio::Cancellable::NONE,
        )
        .is_ok()
}

fn is_timeout(error: &glib::Error) -> bool {
    use glib::translate::{from_glib_full, ToGlibPtr};
    let remote: Option<glib::GString> = unsafe {
        from_glib_full(gio::ffi::g_dbus_error_get_remote_error(
            error.to_glib_none().0,
        ))
    };
    error.matches(gio::IOErrorEnum::TimedOut) || timeout_name(remote.as_deref())
}

fn timeout_name(name: Option<&str>) -> bool {
    matches!(
        name,
        Some(
            "org.freedesktop.DBus.Error.NoReply"
                | "org.freedesktop.DBus.Error.Timeout"
                | "org.freedesktop.DBus.Error.TimedOut"
        )
    )
}

fn unavailable(detail: impl std::fmt::Display) -> FileError {
    FileError::new("scriptShareUnavailable", detail.to_string())
}

fn failed(detail: impl std::fmt::Display) -> FileError {
    FileError::new("scriptShareFailed", detail.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn email_attachment_is_a_handle_array_and_does_not_set_recipients() {
        let parameters = request_parameters("", LinuxShareAction::Email, "safe_token", 0);
        assert_eq!(parameters.type_().as_str(), "(sa{sv})");
        let options = glib::VariantDict::new(Some(&parameters.child_value(1)));
        assert_eq!(
            options.lookup::<String>("handle_token").unwrap(),
            Some("safe_token".into())
        );
        assert_eq!(
            options.lookup::<Vec<Handle>>("attachment_fds").unwrap(),
            Some(vec![Handle(0)])
        );
        assert!(!options.contains("address"));
        assert!(!options.contains("addresses"));
        assert!(!options.contains("body"));
    }

    #[test]
    fn open_file_requests_chooser_with_read_only_descriptor() {
        let parameters = request_parameters("x11:1234", LinuxShareAction::OpenWith, "token", 2);
        assert_eq!(parameters.type_().as_str(), "(sha{sv})");
        assert_eq!(parameters.child_value(1).get::<Handle>(), Some(Handle(2)));
        let options = glib::VariantDict::new(Some(&parameters.child_value(2)));
        assert_eq!(options.lookup::<bool>("ask").unwrap(), Some(true));
        assert_eq!(options.lookup::<bool>("writable").unwrap(), Some(false));
    }

    #[test]
    fn response_status_never_reports_email_sent() {
        assert!(matches!(
            response_outcome(Some(0)).unwrap(),
            ShareOutcome::Requested
        ));
        assert!(matches!(
            response_outcome(Some(1)).unwrap(),
            ShareOutcome::Cancelled
        ));
        assert_eq!(
            response_outcome(Some(2)).unwrap_err().code,
            "scriptShareFailed"
        );
        assert!(matches!(
            response_outcome(Some(3)).unwrap(),
            ShareOutcome::Unknown
        ));
        assert!(matches!(
            response_outcome(None).unwrap(),
            ShareOutcome::Unknown
        ));
    }

    #[test]
    fn request_handles_and_response_signatures_are_checked() {
        let path = format!("{REQUEST_PREFIX}1_2/token");
        let handle = (ObjectPath::try_from(path.clone()).unwrap(),).to_variant();
        assert_eq!(parse_handle(&handle), Some(path));
        assert!(parse_handle(&("/not/an/object/path/variant",).to_variant()).is_none());
        let response =
            glib::Variant::tuple_from_iter([0u32.to_variant(), glib::VariantDict::new(None).end()]);
        assert_eq!(parse_response(&response), Some(0));
        assert_eq!(parse_response(&(0u32, "wrong results").to_variant()), None);
    }

    #[test]
    fn ordinary_method_reply_needs_no_return_fd_list_or_error_conversion() {
        let reply = gio::DBusMessage::new();
        reply.set_message_type(gio::DBusMessageType::MethodReturn);
        let path = format!("{REQUEST_PREFIX}1_2/token");
        reply.set_body(&(ObjectPath::try_from(path.clone()).unwrap(),).to_variant());
        assert!(reply.unix_fd_list().is_none());
        assert_eq!(
            reply.body().and_then(|body| parse_handle(&body)),
            Some(path)
        );
    }
}
