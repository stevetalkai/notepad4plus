use super::node_utilities_models::ShowNodeMode;
use crate::files::FileError;
use std::path::Path;

pub(super) type Recheck<'a> = &'a (dyn Fn() -> Result<(), FileError> + Sync);

#[cfg(any(target_os = "linux", test))]
pub(super) enum ShowAttempt {
    SelectionRequested,
    InterfaceUnavailable,
}

#[cfg(any(target_os = "linux", test))]
pub(super) fn interface_unavailable(remote_error: Option<&str>) -> bool {
    matches!(
        remote_error,
        Some(
            "org.freedesktop.DBus.Error.ServiceUnknown"
                | "org.freedesktop.DBus.Error.NameHasNoOwner"
                | "org.freedesktop.DBus.Error.UnknownObject"
                | "org.freedesktop.DBus.Error.UnknownInterface"
                | "org.freedesktop.DBus.Error.UnknownMethod"
        )
    )
}

#[cfg(any(target_os = "linux", test))]
pub(super) fn show_with_fallback(
    path: &Path,
    recheck: Recheck<'_>,
    select: impl FnOnce(&Path) -> Result<ShowAttempt, FileError>,
    open_parent: impl FnOnce(&Path) -> Result<(), FileError>,
) -> Result<ShowNodeMode, FileError> {
    recheck()?;
    match select(path)? {
        ShowAttempt::SelectionRequested => Ok(ShowNodeMode::SelectionRequested),
        ShowAttempt::InterfaceUnavailable => {
            // A timeout or permission failure never counts as an unsupported interface.
            // Recheck ancestors as well as the object before opening its parent.
            recheck()?;
            open_parent(path.parent().ok_or_else(super::paths::changed)?)?;
            Ok(ShowNodeMode::ParentOpened)
        }
    }
}

#[cfg(target_os = "linux")]
pub(crate) fn show(
    path: &Path,
    _directory: bool,
    recheck: Recheck<'_>,
) -> Result<ShowNodeMode, FileError> {
    super::node_utilities_linux::show(path, recheck)
}

#[cfg(windows)]
pub(crate) fn show(
    path: &Path,
    _directory: bool,
    recheck: Recheck<'_>,
) -> Result<ShowNodeMode, FileError> {
    super::node_utilities_windows::show(path, recheck)
}

#[cfg(target_os = "macos")]
pub(crate) fn show(
    path: &Path,
    directory: bool,
    recheck: Recheck<'_>,
) -> Result<ShowNodeMode, FileError> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSArray, NSURL};
    objc2::rc::autoreleasepool(|_| {
        let url = if directory {
            NSURL::from_directory_path(path)
        } else {
            NSURL::from_file_path(path)
        }
        .ok_or_else(|| {
            FileError::new(
                "workspaceRevealUnavailable",
                "could not construct a native file URL",
            )
        })?;
        let urls = NSArray::from_retained_slice(&[url]);
        recheck()?;
        // This API returns no selection confirmation; report only the submitted request.
        NSWorkspace::sharedWorkspace().activateFileViewerSelectingURLs(&urls);
        Ok(ShowNodeMode::SelectionRequested)
    })
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
pub(crate) fn show(
    _path: &Path,
    _directory: bool,
    _recheck: Recheck<'_>,
) -> Result<ShowNodeMode, FileError> {
    Err(FileError::new(
        "workspaceRevealUnavailable",
        "no file manager adapter for this system",
    ))
}
