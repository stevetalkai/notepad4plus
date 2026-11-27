use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, OpenOptions};
use std::{
    ffi::OsStr,
    io,
    path::{Component, Path},
};

/// Replacement and manifest temporaries must be independently created, never opened by a
/// display path. DELETE access also permits Windows rename/disposition on this held file.
pub fn temp_options() -> OpenOptions {
    let mut options = OpenOptions::new();
    options
        .read(true)
        .write(true)
        .create_new(true)
        .follow(FollowSymlinks::No);
    #[cfg(unix)]
    {
        use cap_std::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    #[cfg(windows)]
    {
        use cap_std::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{
            DELETE, FILE_FLAG_OPEN_REPARSE_POINT, FILE_GENERIC_READ, FILE_GENERIC_WRITE,
        };
        options
            .access_mode(FILE_GENERIC_READ | FILE_GENERIC_WRITE | DELETE)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    options
}

fn basename(name: &OsStr) -> io::Result<()> {
    let mut components = Path::new(name).components();
    if matches!(components.next(), Some(Component::Normal(component)) if component == name)
        && components.next().is_none()
    {
        Ok(())
    } else {
        Err(io::Error::from(io::ErrorKind::InvalidInput))
    }
}

/// Commit relative to an already verified parent. There is no absolute-path fallback.
/// The caller must check both names and the held source identity immediately before this.
pub fn replace_existing(parent: &Dir, source: &File, old: &OsStr, new: &OsStr) -> io::Result<()> {
    basename(old)?;
    basename(new)?;
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    {
        use std::{
            ffi::CString,
            os::{fd::AsRawFd, unix::ffi::OsStrExt},
        };
        let _ = source;
        let old = CString::new(old.as_bytes())
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        let new = CString::new(new.as_bytes())
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        // SAFETY: live C basenames and the held directory descriptor; rename replaces one
        // directory entry, never follows the target link and never uses the process CWD.
        let result = unsafe {
            libc::renameat(
                parent.as_raw_fd(),
                old.as_ptr(),
                parent.as_raw_fd(),
                new.as_ptr(),
            )
        };
        if result == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }
    #[cfg(windows)]
    {
        use std::{
            mem::{offset_of, size_of},
            os::windows::{ffi::OsStrExt, io::AsRawHandle},
        };
        use windows_sys::{
            Wdk::Storage::FileSystem::{FileRenameInformation, FILE_RENAME_INFORMATION},
            Win32::System::IO::IO_STATUS_BLOCK,
        };
        let filename: Vec<u16> = new.encode_wide().collect();
        if filename.contains(&0) {
            return Err(io::Error::from(io::ErrorKind::InvalidInput));
        }
        let bytes = size_of::<FILE_RENAME_INFORMATION>() + filename.len() * size_of::<u16>();
        let size =
            u32::try_from(bytes).map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        let mut buffer = vec![0_usize; bytes.div_ceil(size_of::<usize>())];
        let info = buffer.as_mut_ptr().cast::<FILE_RENAME_INFORMATION>();
        let mut status_block = IO_STATUS_BLOCK::default();
        // SAFETY: aligned allocation includes the complete UTF-16 name. Both handles live
        // through the synchronous NT operation; RootDirectory keeps the name relative.
        unsafe {
            (*info).Anonymous.ReplaceIfExists = true;
            (*info).RootDirectory = parent.as_raw_handle();
            (*info).FileNameLength = (filename.len() * size_of::<u16>()) as u32;
            debug_assert!(
                offset_of!(FILE_RENAME_INFORMATION, FileName) + filename.len() * size_of::<u16>()
                    <= bytes
            );
            std::ptr::copy_nonoverlapping(
                filename.as_ptr(),
                std::ptr::addr_of_mut!((*info).FileName).cast::<u16>(),
                filename.len(),
            );
            nt_set(
                source,
                &mut status_block,
                info.cast(),
                size,
                FileRenameInformation,
            )
        }
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    {
        let _ = (parent, source);
        Err(io::Error::from(io::ErrorKind::Unsupported))
    }
}

/// Only called after the caller has verified that the temporary name still denotes its
/// held file. Windows deletes that handle, avoiding cap_std's absolute removal fallback.
pub fn remove_temporary(parent: &Dir, source: &File, name: &OsStr) -> io::Result<()> {
    basename(name)?;
    #[cfg(unix)]
    {
        use std::{
            ffi::CString,
            os::{fd::AsRawFd, unix::ffi::OsStrExt},
        };
        let _ = source;
        let name = CString::new(name.as_bytes())
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        // SAFETY: live single basename and owned parent descriptor. The caller verifies
        // ownership immediately before this best-effort cleanup, without recursive deletion.
        let result = unsafe { libc::unlinkat(parent.as_raw_fd(), name.as_ptr(), 0) };
        if result == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }
    #[cfg(windows)]
    {
        use std::mem::size_of;
        use windows_sys::{
            Wdk::Storage::FileSystem::{FileDispositionInformation, FILE_DISPOSITION_INFORMATION},
            Win32::System::IO::IO_STATUS_BLOCK,
        };
        let _ = parent;
        let mut permissions = source.metadata()?.permissions();
        if permissions.readonly() {
            permissions.set_readonly(false);
            source.set_permissions(permissions)?;
        }
        let mut info = FILE_DISPOSITION_INFORMATION { DeleteFile: true };
        let mut status_block = IO_STATUS_BLOCK::default();
        // SAFETY: owned DELETE-capable file handle and live fixed-size information buffer.
        unsafe {
            nt_set(
                source,
                &mut status_block,
                std::ptr::addr_of_mut!(info).cast(),
                size_of::<FILE_DISPOSITION_INFORMATION>() as u32,
                FileDispositionInformation,
            )
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (parent, source);
        Err(io::Error::from(io::ErrorKind::Unsupported))
    }
}

#[cfg(windows)]
unsafe fn nt_set(
    source: &File,
    status: &mut windows_sys::Win32::System::IO::IO_STATUS_BLOCK,
    info: *mut std::ffi::c_void,
    length: u32,
    class: windows_sys::Wdk::Storage::FileSystem::FILE_INFORMATION_CLASS,
) -> io::Result<()> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::{
        Wdk::Storage::FileSystem::NtSetInformationFile, Win32::Foundation::RtlNtStatusToDosError,
    };
    // SAFETY: each caller keeps its correctly sized information buffer and file alive.
    let result =
        unsafe { NtSetInformationFile(source.as_raw_handle(), status, info, length, class) };
    if result >= 0 {
        Ok(())
    } else {
        // SAFETY: convert the NTSTATUS just returned by this operation.
        Err(io::Error::from_raw_os_error(
            unsafe { RtlNtStatusToDosError(result) } as i32,
        ))
    }
}
