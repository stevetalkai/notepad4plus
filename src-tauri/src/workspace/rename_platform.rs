use cap_std::fs::{Dir, File};
use std::{ffi::OsStr, io};

/// Exclusive destination, relative to the already checked parent. There is deliberately no
/// fallback to std::fs::rename, cap_std::Dir::rename, or any replace-existing operation.
/// Linux: https://man7.org/linux/man-pages/man2/rename.2.html (RENAME_NOREPLACE).
/// Windows: https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntifs/nf-ntifs-ntsetinformationfile
/// and https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ntifs/ns-ntifs-_file_rename_information
/// document DELETE access, a relative single name and RootDirectory with replacement disabled.
/// macOS: https://developer.apple.com/documentation/foundation/urlresourcevalues/volumesupportsexclusiverenaming
/// identifies the required RENAME_EXCL volume capability. Unsupported volumes are rejected.
pub fn exclusive(parent: &Dir, source: &File, old: &OsStr, new: &OsStr) -> io::Result<()> {
    #[cfg(unix)]
    {
        let _ = source;
    }
    #[cfg(target_os = "linux")]
    {
        use std::{
            ffi::CString,
            os::{fd::AsRawFd, unix::ffi::OsStrExt},
        };
        let old = CString::new(old.as_bytes())
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        let new = CString::new(new.as_bytes())
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        // SAFETY: both C strings live through the call and both FDs are the owned parent Dir.
        let result = unsafe {
            libc::renameat2(
                parent.as_raw_fd(),
                old.as_ptr(),
                parent.as_raw_fd(),
                new.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        };
        if result == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }
    #[cfg(target_os = "macos")]
    {
        use std::{
            ffi::CString,
            os::{fd::AsRawFd, unix::ffi::OsStrExt},
        };
        let old = CString::new(old.as_bytes())
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        let new = CString::new(new.as_bytes())
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        // SAFETY: live NUL-terminated basenames and live parent descriptors; no absolute path.
        let result = unsafe {
            libc::renameatx_np(
                parent.as_raw_fd(),
                old.as_ptr(),
                parent.as_raw_fd(),
                new.as_ptr(),
                libc::RENAME_EXCL,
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
            Wdk::Storage::FileSystem::{
                FileRenameInformation, NtSetInformationFile, FILE_RENAME_INFORMATION,
            },
            Win32::{Foundation::RtlNtStatusToDosError, System::IO::IO_STATUS_BLOCK},
        };
        let _ = old; // Windows renames the opened source handle, not its possibly replaced name.
        let filename: Vec<u16> = new.encode_wide().collect();
        let bytes = size_of::<FILE_RENAME_INFORMATION>() + filename.len() * size_of::<u16>();
        let size =
            u32::try_from(bytes).map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        // Vec<usize> supplies FILE_RENAME_INFORMATION's alignment and variable tail.
        let mut buffer = vec![0_usize; bytes.div_ceil(size_of::<usize>())];
        let info = buffer.as_mut_ptr().cast::<FILE_RENAME_INFORMATION>();
        let mut status_block = IO_STATUS_BLOCK::default();
        // SAFETY: aligned zeroed allocation has enough space for the complete UTF-16 tail;
        // parent/source handles stay alive, and ReplaceIfExists stays false (zero).
        let result = unsafe {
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
            // Use the documented NT relative-handle operation directly. The Win32 wrapper
            // has reported implementations that rewrite it against CWD with RootDirectory:
            // https://learn.microsoft.com/ja-jp/answers/questions/6015074/setfileinformationbyhandle-filerenameinfo-rootdire
            // cap_std opens a synchronous handle, so this call completes before validation.
            NtSetInformationFile(
                source.as_raw_handle(),
                &mut status_block,
                info.cast(),
                size,
                FileRenameInformation,
            )
        };
        if result >= 0 {
            Ok(())
        } else {
            // SAFETY: status is the NTSTATUS just returned by the synchronous operation.
            Err(io::Error::from_raw_os_error(
                unsafe { RtlNtStatusToDosError(result) } as i32,
            ))
        }
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    {
        let _ = (parent, source, old, new);
        Err(io::Error::from(io::ErrorKind::Unsupported))
    }
}

pub(super) fn unsupported(error: &io::Error) -> bool {
    if error.kind() == io::ErrorKind::Unsupported {
        return true;
    }
    #[cfg(unix)]
    if error
        .raw_os_error()
        .is_some_and(|e| [libc::ENOSYS, libc::ENOTSUP, libc::EINVAL].contains(&e))
    {
        return true;
    }
    #[cfg(windows)]
    if error
        .raw_os_error()
        .is_some_and(|e| [1, 50, 87, 120].contains(&e))
    {
        return true;
    }
    false
}
