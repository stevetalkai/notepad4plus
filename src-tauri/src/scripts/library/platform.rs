use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, File, OpenOptions};
use std::{
    ffi::OsStr,
    io,
    path::{Component, Path},
};

pub(super) fn temporary_options() -> OpenOptions {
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
    if matches!(components.next(), Some(Component::Normal(part)) if part == name)
        && components.next().is_none()
    {
        Ok(())
    } else {
        Err(io::Error::from(io::ErrorKind::InvalidInput))
    }
}

/// Every operation is relative to the held parent, without an absolute-path fallback.
/// For an absent target, refuse an entry that another writer has created in the meantime.
pub(super) fn commit(
    parent: &Dir,
    source: &File,
    temporary: &OsStr,
    target: &OsStr,
    replace: bool,
) -> io::Result<()> {
    basename(temporary)?;
    basename(target)?;
    #[cfg(unix)]
    {
        use std::{
            ffi::CString,
            os::{fd::AsRawFd, unix::ffi::OsStrExt},
        };
        let _ = source;
        let temporary = CString::new(temporary.as_bytes())
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        let target = CString::new(target.as_bytes())
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        // SAFETY: both names are live, single components inside the held directory.
        let result = unsafe {
            if replace {
                libc::renameat(
                    parent.as_raw_fd(),
                    temporary.as_ptr(),
                    parent.as_raw_fd(),
                    target.as_ptr(),
                )
            } else {
                libc::linkat(
                    parent.as_raw_fd(),
                    temporary.as_ptr(),
                    parent.as_raw_fd(),
                    target.as_ptr(),
                    0,
                )
            }
        };
        if result != 0 {
            return Err(io::Error::last_os_error());
        }
        if !replace {
            // The exclusive link is the commit. Failure to unlink our owned staging name
            // does not undo the committed target; cleanup is best effort.
            unsafe {
                libc::unlinkat(parent.as_raw_fd(), temporary.as_ptr(), 0);
            }
        }
        Ok(())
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
        let filename: Vec<u16> = target.encode_wide().collect();
        if filename.contains(&0) {
            return Err(io::Error::from(io::ErrorKind::InvalidInput));
        }
        let bytes = size_of::<FILE_RENAME_INFORMATION>() + filename.len() * size_of::<u16>();
        let length =
            u32::try_from(bytes).map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        let mut buffer = vec![0_usize; bytes.div_ceil(size_of::<usize>())];
        let info = buffer.as_mut_ptr().cast::<FILE_RENAME_INFORMATION>();
        let mut status = IO_STATUS_BLOCK::default();
        // SAFETY: aligned allocation holds the fixed structure and complete UTF-16 name.
        unsafe {
            (*info).Anonymous.ReplaceIfExists = replace;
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
                &mut status,
                info.cast(),
                length,
                FileRenameInformation,
            )
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (parent, source, replace);
        Err(io::Error::from(io::ErrorKind::Unsupported))
    }
}

pub(super) fn remove_owned(parent: &Dir, file: &File, name: &OsStr) -> io::Result<()> {
    basename(name)?;
    #[cfg(unix)]
    {
        use std::{
            ffi::CString,
            os::{fd::AsRawFd, unix::ffi::OsStrExt},
        };
        let _ = file;
        let name = CString::new(name.as_bytes())
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        // SAFETY: caller has checked that this name still denotes its held staging file.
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
        let mut status = IO_STATUS_BLOCK::default();
        let mut info = FILE_DISPOSITION_INFORMATION { DeleteFile: true };
        // SAFETY: live DELETE-capable owned handle and fixed-size information buffer.
        unsafe {
            nt_set(
                file,
                &mut status,
                std::ptr::addr_of_mut!(info).cast(),
                size_of::<FILE_DISPOSITION_INFORMATION>() as u32,
                FileDispositionInformation,
            )
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (parent, file);
        Err(io::Error::from(io::ErrorKind::Unsupported))
    }
}

pub(super) fn sync_parent(parent: &Dir) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        // SAFETY: the directory remains open throughout the synchronous flush.
        if unsafe { libc::fsync(parent.as_raw_fd()) } != 0 {
            return Err(io::Error::last_os_error());
        }
    }
    #[cfg(not(unix))]
    {
        let _ = parent;
    }
    Ok(())
}

#[cfg(windows)]
unsafe fn nt_set(
    file: &File,
    status: &mut windows_sys::Win32::System::IO::IO_STATUS_BLOCK,
    info: *mut std::ffi::c_void,
    length: u32,
    class: windows_sys::Wdk::Storage::FileSystem::FILE_INFORMATION_CLASS,
) -> io::Result<()> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::{
        Wdk::Storage::FileSystem::NtSetInformationFile, Win32::Foundation::RtlNtStatusToDosError,
    };
    // SAFETY: caller owns the correctly sized information buffer and both live handles.
    let result = unsafe { NtSetInformationFile(file.as_raw_handle(), status, info, length, class) };
    if result >= 0 {
        Ok(())
    } else {
        Err(io::Error::from_raw_os_error(
            unsafe { RtlNtStatusToDosError(result) } as i32,
        ))
    }
}
