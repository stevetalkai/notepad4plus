#![allow(non_snake_case)]
use super::paths::{self, Identity};
use super::trash_platform::TrashReceipt;
use crate::files::FileError;
use std::{
    ffi::OsString,
    os::windows::ffi::{OsStrExt, OsStringExt},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use windows::{
    core::{implement, Error, Ref, Result as WinResult, HRESULT, PCWSTR},
    Win32::{
        Foundation::{E_ABORT, E_FAIL},
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_APARTMENTTHREADED,
        },
        System::SystemInformation::{
            VerSetConditionMask, VerifyVersionInfoW, OSVERSIONINFOEXW, VER_MAJORVERSION,
            VER_MINORVERSION, VER_SERVICEPACKMAJOR, VER_SERVICEPACKMINOR,
        },
        UI::Shell::{
            FileOperation, IFileOperation, IFileOperationProgressSink,
            IFileOperationProgressSink_Impl, IShellItem, SHCreateItemFromParsingName,
            FOFX_EARLYFAILURE, FOFX_RECYCLEONDELETE, FOF_NOCONFIRMATION, FOF_NOERRORUI,
            FOF_NO_CONNECTED_ELEMENTS, FOF_SILENT, SIGDN_FILESYSPATH,
            TSF_DELETE_RECYCLE_IF_POSSIBLE,
        },
    },
};

type Outcome = Arc<Mutex<Option<Result<PathBuf, String>>>>;

fn abort() -> WinResult<()> {
    Err(Error::from_hresult(E_ABORT))
}

fn shell_path(item: &IShellItem) -> WinResult<PathBuf> {
    unsafe {
        let value = item.GetDisplayName(SIGDN_FILESYSPATH)?;
        let path = PathBuf::from(OsString::from_wide(value.as_wide()));
        CoTaskMemFree(Some(value.0.cast()));
        Ok(path)
    }
}

#[implement(IFileOperationProgressSink)]
struct Sink {
    source: PathBuf,
    expected_identity: Identity,
    outcome: Outcome,
}

fn check_item(path: &Path, identity: Identity) -> WinResult<()> {
    let check = || {
        let parent = paths::open_absolute_directory(path.parent().ok_or_else(paths::changed)?)?;
        let metadata = parent.symlink_metadata(path.file_name().ok_or_else(paths::changed)?)?;
        paths::reject_link(&metadata)?;
        if Identity::of(&metadata) != identity {
            return Err(paths::changed());
        }
        Ok::<_, FileError>(())
    };
    check().map_err(|error| Error::new(E_ABORT, error.detail))
}

impl IFileOperationProgressSink_Impl for Sink_Impl {
    fn StartOperations(&self) -> WinResult<()> {
        Ok(())
    }
    fn FinishOperations(&self, result: HRESULT) -> WinResult<()> {
        result.ok()
    }
    fn PreDeleteItem(&self, flags: u32, item: Ref<IShellItem>) -> WinResult<()> {
        // The dedicated RECYCLEONDELETE flag is the no-permanent-delete contract.
        // Also reject an unexpected item or an operation not marked for recycling.
        if flags & TSF_DELETE_RECYCLE_IF_POSSIBLE.0 as u32 == 0
            || shell_path(item.as_ref().ok_or_else(|| Error::from_hresult(E_ABORT))?)?
                != self.source
        {
            return abort();
        }
        check_item(&self.source, self.expected_identity)?;
        Ok(())
    }
    fn PostDeleteItem(
        &self,
        _flags: u32,
        _item: Ref<IShellItem>,
        result: HRESULT,
        created: Ref<IShellItem>,
    ) -> WinResult<()> {
        // Microsoft: psiNewlyCreated identifies the Recycle Bin item; NULL means
        // fully deleted. A queued DeleteItem success alone is not a trash success.
        let receipt = result.ok().and_then(|_| {
            shell_path(
                created
                    .as_ref()
                    .ok_or_else(|| Error::from_hresult(E_FAIL))?,
            )
        });
        *self
            .outcome
            .lock()
            .map_err(|_| Error::from_hresult(E_FAIL))? =
            Some(receipt.map_err(|error| error.to_string()));
        Ok(())
    }
    fn PreRenameItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> WinResult<()> {
        abort()
    }
    fn PostRenameItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: &PCWSTR,
        _: HRESULT,
        _: Ref<IShellItem>,
    ) -> WinResult<()> {
        abort()
    }
    fn PreMoveItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: Ref<IShellItem>,
        _: &PCWSTR,
    ) -> WinResult<()> {
        abort()
    }
    fn PostMoveItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: Ref<IShellItem>,
        _: &PCWSTR,
        _: HRESULT,
        _: Ref<IShellItem>,
    ) -> WinResult<()> {
        abort()
    }
    fn PreCopyItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: Ref<IShellItem>,
        _: &PCWSTR,
    ) -> WinResult<()> {
        abort()
    }
    fn PostCopyItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: Ref<IShellItem>,
        _: &PCWSTR,
        _: HRESULT,
        _: Ref<IShellItem>,
    ) -> WinResult<()> {
        abort()
    }
    fn PreNewItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> WinResult<()> {
        abort()
    }
    fn PostNewItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: &PCWSTR,
        _: &PCWSTR,
        _: u32,
        _: HRESULT,
        _: Ref<IShellItem>,
    ) -> WinResult<()> {
        abort()
    }
    fn UpdateProgress(&self, _: u32, _: u32) -> WinResult<()> {
        Ok(())
    }
    fn ResetTimer(&self) -> WinResult<()> {
        Ok(())
    }
    fn PauseTimer(&self) -> WinResult<()> {
        Ok(())
    }
    fn ResumeTimer(&self) -> WinResult<()> {
        Ok(())
    }
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

pub(super) fn trash(
    path: &Path,
    _directory: bool,
    identity: Identity,
) -> Result<TrashReceipt, FileError> {
    // Official flags: https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-ifileoperation-setoperationflags
    // Real receipt: https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-ifileoperationprogresssink-postdeleteitem
    // Windows 8+ RECYCLEONDELETE is mandatory; ALLOWUNDO alone is only "if possible".
    // https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-verifyversioninfow
    // Even an unmanifested Windows 10 app reports at least 6.2. A failed check
    // refuses operation before DeleteItem, including unknown/older implementations.
    let version_supported = unsafe {
        let mut required = OSVERSIONINFOEXW {
            dwOSVersionInfoSize: std::mem::size_of::<OSVERSIONINFOEXW>() as u32,
            dwMajorVersion: 6,
            dwMinorVersion: 2,
            ..Default::default()
        };
        let fields = [
            VER_MAJORVERSION,
            VER_MINORVERSION,
            VER_SERVICEPACKMAJOR,
            VER_SERVICEPACKMINOR,
        ];
        let mask = fields
            .iter()
            .fold(0, |mask, field| VerSetConditionMask(mask, *field, 3)); // VER_GREATER_EQUAL
        VerifyVersionInfoW(
            &mut required,
            fields
                .iter()
                .copied()
                .fold(Default::default(), |all, field| all | field),
            mask,
        )
    };
    if let Err(error) = version_supported {
        return Err(FileError::new(
            "workspaceTrashUnsupported",
            error.to_string(),
        ));
    }
    let run = || -> WinResult<TrashReceipt> {
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
            let _apartment = Apartment;
            let operation: IFileOperation =
                CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER)?;
            operation.SetOperationFlags(
                FOFX_RECYCLEONDELETE
                    | FOFX_EARLYFAILURE
                    | FOF_NOERRORUI
                    | FOF_SILENT
                    | FOF_NOCONFIRMATION
                    | FOF_NO_CONNECTED_ELEMENTS,
            )?;
            let name: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
            let item: IShellItem = SHCreateItemFromParsingName(PCWSTR(name.as_ptr()), None)?;
            // Shell may remove the \\?\ prefix. Compare callbacks in its own native form,
            // then validate the actual file identity without lossy string conversions.
            let source = shell_path(&item)?;
            check_item(&source, identity)?;
            let outcome: Outcome = Arc::new(Mutex::new(None));
            let sink: IFileOperationProgressSink = Sink {
                source,
                expected_identity: identity,
                outcome: outcome.clone(),
            }
            .into();
            operation.DeleteItem(&item, &sink)?;
            operation.PerformOperations()?;
            if operation.GetAnyOperationsAborted()?.as_bool() {
                return Err(Error::from_hresult(E_ABORT));
            }
            let receipt = outcome
                .lock()
                .map_err(|_| Error::from_hresult(E_FAIL))?
                .take();
            let destination = receipt
                .ok_or_else(|| Error::from_hresult(E_FAIL))?
                .map_err(|detail| Error::new(E_FAIL, detail))?;
            Ok(TrashReceipt {
                destination: Some(destination),
            })
        }
    };
    run().map_err(|error| FileError::new("workspaceTrashUnavailable", error.to_string()))
}
