use super::{node_utilities_models::ShowNodeMode, node_utilities_platform::Recheck};
use crate::files::FileError;
use std::{
    ffi::OsString,
    os::windows::ffi::{OsStrExt, OsStringExt},
    path::{Path, PathBuf},
    ptr,
};
use windows::{
    core::PCWSTR,
    Win32::{
        System::Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED},
        UI::Shell::{
            Common::ITEMIDLIST, SHGetPathFromIDListEx, SHOpenFolderAndSelectItems,
            SHParseDisplayName, GPFIDL_DEFAULT,
        },
    },
};

fn unavailable(error: impl ToString) -> FileError {
    FileError::new("workspaceRevealUnavailable", error.to_string())
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

struct ItemId(*mut ITEMIDLIST);
impl Drop for ItemId {
    fn drop(&mut self) {
        unsafe { CoTaskMemFree(Some(self.0.cast())) }
    }
}

fn shell_path(path: &Path) -> PathBuf {
    // Explorer may report the equivalent ordinary DOS/UNC spelling while the
    // selected root is canonicalized with the extended-length prefix.
    let wide: Vec<_> = path.as_os_str().encode_wide().collect();
    let extended_unc: Vec<_> = "\\\\?\\UNC\\".encode_utf16().collect();
    let extended: Vec<_> = "\\\\?\\".encode_utf16().collect();
    if wide.starts_with(&extended_unc) {
        let mut normalized: Vec<_> = "\\\\".encode_utf16().collect();
        normalized.extend_from_slice(&wide[extended_unc.len()..]);
        PathBuf::from(OsString::from_wide(&normalized))
    } else if wide.starts_with(&extended) {
        PathBuf::from(OsString::from_wide(&wide[extended.len()..]))
    } else {
        path.into()
    }
}

fn execute(path: &Path, recheck: Recheck<'_>) -> Result<ShowNodeMode, FileError> {
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(unavailable)?;
        let _apartment = Apartment;
        let native_path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut item = ptr::null_mut();
        // Microsoft recommends background parsing. cidl=0 below means this PIDL
        // names the single item; Explorer opens its parent and requests selection.
        // https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/nf-shlobj_core-shparsedisplayname
        SHParseDisplayName(PCWSTR(native_path.as_ptr()), None, &mut item, 0, None)
            .map_err(unavailable)?;
        let item = ItemId(item);
        if item.0.is_null() {
            return Err(unavailable("Shell returned no item identifier"));
        }
        let mut resolved = vec![0_u16; 32_768];
        if !SHGetPathFromIDListEx(item.0, &mut resolved, GPFIDL_DEFAULT).as_bool() {
            return Err(unavailable("Shell item has no filesystem path"));
        }
        let length = resolved
            .iter()
            .position(|value| *value == 0)
            .ok_or_else(|| unavailable("Shell returned an unterminated filesystem path"))?;
        let resolved = PathBuf::from(OsString::from_wide(&resolved[..length]));
        if shell_path(&resolved) != shell_path(path) {
            return Err(super::paths::changed());
        }
        recheck()?;
        // https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/nf-shlobj_core-shopenfolderandselectitems
        SHOpenFolderAndSelectItems(item.0, None, 0).map_err(unavailable)?;
        Ok(ShowNodeMode::SelectionRequested)
    }
}

pub(super) fn show(path: &Path, recheck: Recheck<'_>) -> Result<ShowNodeMode, FileError> {
    // A fresh apartment avoids depending on the reused Tauri worker's COM mode.
    std::thread::scope(|scope| scope.spawn(|| execute(path, recheck)).join())
        .map_err(|_| unavailable("file manager worker did not complete"))?
}
