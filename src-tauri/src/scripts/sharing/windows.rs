//! Windows share source, using the per-HWND desktop interop API.
//!
//! Sources: Microsoft `integrate-sharesheet-send` / `display-ui-objects`, and the
//! installed windows 0.62.2 projections. This shares an actual StorageFile, never
//! a path string. TargetApplicationChosen only acknowledges a request handed to
//! a target; it does not prove that the target sent/uploaded the file.
//! https://learn.microsoft.com/en-us/windows/apps/develop/windows-integration/integrate-sharesheet-send
//! https://learn.microsoft.com/en-us/windows/apps/develop/ui/display-ui-objects

use super::ShareOutcome;
use crate::files::FileError;
use std::{
    cell::RefCell,
    collections::HashMap,
    marker::PhantomData,
    os::windows::ffi::OsStrExt,
    path::PathBuf,
    rc::Rc,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use windows::{
    core::{factory, AgileReference, IInspectable, Interface, HSTRING},
    ApplicationModel::DataTransfer::{
        DataPackage, DataPackageOperation, DataRequestedEventArgs, DataTransferManager,
        TargetApplicationChosenEventArgs,
    },
    Foundation::TypedEventHandler,
    Storage::{IStorageItem, StorageFile},
    Win32::{
        Foundation::{E_NOINTERFACE, HWND},
        System::WinRT::{
            RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED, RO_INIT_SINGLETHREADED,
            RO_INIT_TYPE,
        },
        UI::{Shell::IDataTransferManagerInterop, WindowsAndMessaging::IsWindow},
    },
};
use windows_collections::IIterable;

const SHARE_WAIT: Duration = Duration::from_secs(120);
const POLL_INTERVAL: Duration = Duration::from_millis(25);

// DataTransferManager uses standard COM marshaling and is deliberately not sent
// between threads. Its event tokens and our balanced STA initialization stay on
// Tauri's UI thread. StorageFile crosses apartments only via AgileReference.
thread_local! {
    static ACTIVE: RefCell<HashMap<String, UiHandlers>> = RefCell::new(HashMap::new());
}

/// Called by the parent on a background thread; never opens the share sheet.
pub(super) fn available() -> Result<bool, FileError> {
    let _apartment = Apartment::mta().map_err(unavailable)?;
    let capability = (|| {
        if !DataTransferManager::IsSupported()? {
            return Ok(false);
        }
        let _interop = factory::<DataTransferManager, IDataTransferManagerInterop>()?;
        Ok(true)
    })();
    capability.or_else(|error: windows::core::Error| {
        if error.code() == E_NOINTERFACE {
            Ok(false)
        } else {
            Err(unavailable(error))
        }
    })
}

/// The parent retains `path` for delayed reads, including unknown/cancelled
/// outcomes. Dropping this future stops our callbacks but never removes the file
/// or claims to dismiss Windows' share sheet. The parent's cancellation flag
/// likewise interrupts waiting with Unknown; only ShareCanceled means Cancelled.
pub(super) async fn share(
    window: tauri::WebviewWindow,
    path: PathBuf,
    title: String,
    cancel: Arc<AtomicBool>,
) -> Result<ShareOutcome, FileError> {
    let deadline = Instant::now() + SHARE_WAIT;
    let (sender, receiver) = mpsc::channel();
    let state = Arc::new(ShareState::new(sender, cancel, deadline));
    let id = uuid::Uuid::new_v4().to_string();
    let _guard = ShareGuard {
        window: window.clone(),
        id: id.clone(),
        state: state.clone(),
    };
    let preparation_state = state.clone();
    let file = tauri::async_runtime::spawn_blocking(move || prepare_file(path, &preparation_state))
        .await
        .map_err(failed)??;
    let Some(file) = file else {
        return Ok(ShareOutcome::Unknown);
    };
    let owner = window.clone();
    let ui_state = state.clone();
    window
        .run_on_main_thread(move || {
            if let Err(error) = install(owner, id, file, title, ui_state.clone()) {
                ui_state.finish(Err(error));
            }
        })
        .map_err(unavailable)?;
    tauri::async_runtime::spawn_blocking(move || wait_for_result(receiver, &state))
        .await
        .map_err(failed)?
}

struct Apartment {
    // A COM initialization must be balanced on the very same OS thread.
    _thread: PhantomData<Rc<()>>,
}

impl Apartment {
    fn initialize(kind: RO_INIT_TYPE) -> windows::core::Result<Self> {
        // Both S_OK and S_FALSE require a balancing RoUninitialize. An existing
        // incompatible apartment returns an error and is not uninitialized.
        unsafe { RoInitialize(kind)? };
        Ok(Self {
            _thread: PhantomData,
        })
    }

    fn mta() -> windows::core::Result<Self> {
        Self::initialize(RO_INIT_MULTITHREADED)
    }

    fn sta() -> windows::core::Result<Self> {
        Self::initialize(RO_INIT_SINGLETHREADED)
    }
}

impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() };
    }
}

fn prepare_file(
    path: PathBuf,
    state: &ShareState,
) -> Result<Option<AgileReference<StorageFile>>, FileError> {
    if state.stop_if_needed() {
        return Ok(None);
    }
    let _apartment = Apartment::mta().map_err(unavailable)?;
    let wide: Vec<u16> = path.as_os_str().encode_wide().collect();
    let operation =
        StorageFile::GetFileFromPathAsync(&HSTRING::from_wide(&wide)).map_err(failed)?;
    // The 0.62 async projection's AsyncStatus::Started is 0. Avoid a second
    // direct windows-future dependency solely to name this inferred enum type.
    while operation.Status().map_err(failed)?.0 == 0 {
        if state.stop_if_needed() {
            let _ = operation.Cancel();
            return Ok(None);
        }
        std::thread::sleep(POLL_INTERVAL);
    }
    if state.stop_if_needed() {
        let _ = operation.Cancel();
        return Ok(None);
    }
    let file = operation.GetResults().map_err(failed)?;
    AgileReference::new(&file).map(Some).map_err(failed)
}

fn install(
    window: tauri::WebviewWindow,
    id: String,
    file: AgileReference<StorageFile>,
    title: String,
    state: Arc<ShareState>,
) -> Result<(), FileError> {
    if state.stop_if_needed() {
        return Ok(());
    }
    let hwnd = window.hwnd().map_err(unavailable)?;
    let hwnd = HWND(hwnd.0);
    if !unsafe { IsWindow(Some(hwnd)).as_bool() } {
        return Err(unavailable("share owner window no longer exists"));
    }
    let occupied = ACTIVE.with(|active| {
        active
            .borrow()
            .values()
            .any(|handlers| handlers.hwnd == hwnd.0 as usize)
    });
    if occupied {
        return Err(unavailable("another share request owns this window"));
    }
    let apartment = Apartment::sta().map_err(unavailable)?;
    if !DataTransferManager::IsSupported().map_err(unavailable)? {
        return Err(unavailable("Windows sharing is not available"));
    }
    let interop =
        factory::<DataTransferManager, IDataTransferManagerInterop>().map_err(unavailable)?;
    let manager: DataTransferManager =
        unsafe { interop.GetForWindow(hwnd) }.map_err(unavailable)?;
    let mut handlers = UiHandlers {
        hwnd: hwnd.0 as usize,
        manager,
        requested_token: None,
        chosen_token: None,
        state: state.clone(),
        _apartment: apartment,
    };
    let request_state = Arc::downgrade(&state);
    handlers.requested_token = Some(
        handlers
            .manager
            .DataRequested(&TypedEventHandler::<
                DataTransferManager,
                DataRequestedEventArgs,
            >::new(move |_, args| {
                let Some(state) = request_state.upgrade() else {
                    return Ok(());
                };
                if state.stop_if_needed() {
                    return Ok(());
                }
                let result = args
                    .ok()
                    .and_then(|args| provide_file(args, &file, &title, &state));
                if let Err(error) = &result {
                    state.finish(Err(failed(error)));
                }
                result
            }))
            .map_err(failed)?,
    );
    let chosen_state = Arc::downgrade(&state);
    handlers.chosen_token = Some(
        handlers
            .manager
            .TargetApplicationChosen(&TypedEventHandler::<
                DataTransferManager,
                TargetApplicationChosenEventArgs,
            >::new(move |_, _| {
                if let Some(state) = chosen_state.upgrade() {
                    state.mark_chosen();
                }
                Ok(())
            }))
            .map_err(failed)?,
    );
    // Insert before ShowShareUI: its DataRequested may run synchronously.
    ACTIVE.with(|active| active.borrow_mut().insert(id.clone(), handlers));
    if state.stop_if_needed() {
        detach(&id);
        return Ok(());
    }
    if let Err(error) = unsafe { interop.ShowShareUIForWindow(hwnd) } {
        detach(&id);
        return Err(failed(error));
    }
    Ok(())
}

fn provide_file(
    args: &DataRequestedEventArgs,
    file: &AgileReference<StorageFile>,
    title: &str,
    state: &Arc<ShareState>,
) -> windows::core::Result<()> {
    let request = args.Request()?;
    let data = request.Data()?;
    let mut events = PackageHandlers {
        data,
        cancelled_token: None,
    };
    let cancelled_state = Arc::downgrade(state);
    match events
        .data
        .ShareCanceled(&TypedEventHandler::<DataPackage, IInspectable>::new(
            move |_, _| {
                if let Some(state) = cancelled_state.upgrade() {
                    state.finish(Ok(ShareOutcome::Cancelled));
                }
                Ok(())
            },
        )) {
        Ok(token) => events.cancelled_token = Some(token),
        // IDataPackage4 / ShareCanceled arrived in Windows 10 2004. Windows
        // 1903 can still share; a dismissal without evidence ends as Unknown.
        Err(error) if error.code() == E_NOINTERFACE => {}
        Err(error) => return Err(error),
    }
    let item: IStorageItem = file.resolve()?.cast()?;
    let items = IIterable::<IStorageItem>::from(vec![Some(item)]);
    events.data.Properties()?.SetTitle(&HSTRING::from(title))?;
    events
        .data
        .SetRequestedOperation(DataPackageOperation::Copy)?;
    events.data.SetStorageItems(&items, true)?;
    let previous = state
        .package
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .replace(events);
    drop(previous);
    state.mark_provided();
    Ok(())
}

struct PackageHandlers {
    data: DataPackage,
    cancelled_token: Option<i64>,
}

impl Drop for PackageHandlers {
    fn drop(&mut self) {
        if let Some(token) = self.cancelled_token {
            let _ = self.data.RemoveShareCanceled(token);
        }
    }
}

struct UiHandlers {
    hwnd: usize,
    manager: DataTransferManager,
    requested_token: Option<i64>,
    chosen_token: Option<i64>,
    state: Arc<ShareState>,
    // Declared last so manager/package interfaces drop before uninitializing.
    _apartment: Apartment,
}

impl Drop for UiHandlers {
    fn drop(&mut self) {
        if let Some(token) = self.requested_token {
            let _ = self.manager.RemoveDataRequested(token);
        }
        if let Some(token) = self.chosen_token {
            let _ = self.manager.RemoveTargetApplicationChosen(token);
        }
        let package = self
            .state
            .package
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
        drop(package);
    }
}

fn detach(id: &str) {
    // COM unregistration may reenter callbacks. Drop outside RefCell's borrow.
    let handlers = ACTIVE.with(|active| active.borrow_mut().remove(id));
    drop(handlers);
}

struct ShareGuard {
    window: tauri::WebviewWindow,
    id: String,
    state: Arc<ShareState>,
}

impl Drop for ShareGuard {
    fn drop(&mut self) {
        self.state.finish(Ok(ShareOutcome::Unknown));
        let id = self.id.clone();
        // If the UI event loop is already gone, thread-local destruction owns
        // the remaining handlers. Never move the manager to this async thread.
        let _ = self.window.run_on_main_thread(move || detach(&id));
    }
}

#[derive(Default)]
struct Progress {
    provided: bool,
    chosen: bool,
    finished: bool,
}

struct ShareState {
    progress: Mutex<Progress>,
    package: Mutex<Option<PackageHandlers>>,
    sender: Sender<Result<ShareOutcome, FileError>>,
    cancel: Arc<AtomicBool>,
    deadline: Instant,
}

impl ShareState {
    fn new(
        sender: Sender<Result<ShareOutcome, FileError>>,
        cancel: Arc<AtomicBool>,
        deadline: Instant,
    ) -> Self {
        Self {
            progress: Mutex::new(Progress::default()),
            package: Mutex::new(None),
            sender,
            cancel,
            deadline,
        }
    }

    fn finish(&self, result: Result<ShareOutcome, FileError>) {
        let mut progress = self
            .progress
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        self.finish_locked(&mut progress, result);
    }

    fn finish_locked(&self, progress: &mut Progress, result: Result<ShareOutcome, FileError>) {
        if !progress.finished {
            progress.finished = true;
            let _ = self.sender.send(result);
        }
    }

    fn stop_if_needed(&self) -> bool {
        let mut progress = self
            .progress
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if self.cancel.load(Ordering::Acquire) || Instant::now() >= self.deadline {
            self.finish_locked(&mut progress, Ok(ShareOutcome::Unknown));
        }
        progress.finished
    }

    fn mark_provided(&self) {
        self.advance(true);
    }

    fn mark_chosen(&self) {
        self.advance(false);
    }

    fn advance(&self, provided: bool) {
        let mut progress = self
            .progress
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if self.cancel.load(Ordering::Acquire) || Instant::now() >= self.deadline {
            self.finish_locked(&mut progress, Ok(ShareOutcome::Unknown));
        }
        if progress.finished {
            return;
        }
        if provided {
            progress.provided = true;
        } else {
            progress.chosen = true;
        }
        if progress.provided && progress.chosen {
            self.finish_locked(&mut progress, Ok(ShareOutcome::Requested));
        }
    }
}

fn wait_for_result(
    receiver: Receiver<Result<ShareOutcome, FileError>>,
    state: &ShareState,
) -> Result<ShareOutcome, FileError> {
    loop {
        state.stop_if_needed();
        match receiver.recv_timeout(POLL_INTERVAL) {
            Ok(result) => return result,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err(failed("Windows share result channel disconnected"));
            }
        }
    }
}

fn unavailable(error: impl std::fmt::Display) -> FileError {
    FileError::new("scriptShareUnavailable", error.to_string())
}

fn failed(error: impl std::fmt::Display) -> FileError {
    FileError::new("scriptShareFailed", error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state() -> (Arc<ShareState>, Receiver<Result<ShareOutcome, FileError>>) {
        let (sender, receiver) = mpsc::channel();
        (
            Arc::new(ShareState::new(
                sender,
                Arc::new(AtomicBool::new(false)),
                Instant::now() + SHARE_WAIT,
            )),
            receiver,
        )
    }

    #[test]
    fn preparing_file_or_opening_sheet_alone_never_reports_a_request() {
        let (state, receiver) = state();
        state.mark_provided();
        assert!(matches!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty)
        ));
        state.mark_chosen();
        assert!(matches!(
            receiver.try_recv(),
            Ok(Ok(ShareOutcome::Requested))
        ));
    }

    #[test]
    fn target_chosen_before_data_requires_successful_storage_items() {
        let (state, receiver) = state();
        state.mark_chosen();
        assert!(matches!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty)
        ));
        state.finish(Err(failed("StorageItems failed")));
        state.mark_provided();
        assert_eq!(
            receiver.try_recv().unwrap().err().unwrap().code,
            "scriptShareFailed"
        );
        assert!(matches!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty)
        ));
    }

    #[test]
    fn system_cancellation_is_terminal_and_late_delivery_is_ignored() {
        let (state, receiver) = state();
        state.finish(Ok(ShareOutcome::Cancelled));
        state.mark_chosen();
        state.mark_provided();
        assert!(matches!(
            receiver.try_recv(),
            Ok(Ok(ShareOutcome::Cancelled))
        ));
        assert!(matches!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty)
        ));
    }

    #[test]
    fn owner_cancellation_interrupts_wait_without_claiming_sheet_cancelled() {
        let (state, receiver) = state();
        state.cancel.store(true, Ordering::Release);
        state.mark_provided();
        state.mark_chosen();
        assert!(matches!(
            wait_for_result(receiver, &state),
            Ok(ShareOutcome::Unknown)
        ));
    }

    #[test]
    fn expiry_and_duplicate_callbacks_cannot_create_a_late_success() {
        let (sender, receiver) = mpsc::channel();
        let state = ShareState::new(
            sender,
            Arc::new(AtomicBool::new(false)),
            Instant::now() - Duration::from_secs(1),
        );
        state.mark_chosen();
        state.mark_provided();
        state.finish(Ok(ShareOutcome::Requested));
        assert!(matches!(receiver.try_recv(), Ok(Ok(ShareOutcome::Unknown))));
        assert!(matches!(
            receiver.try_recv(),
            Err(mpsc::TryRecvError::Empty)
        ));
    }
}
