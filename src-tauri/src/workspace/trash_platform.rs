use super::paths::Identity;
use crate::files::FileError;
use std::path::{Path, PathBuf};

pub(super) struct TrashReceipt {
    // GIO confirms recovery-capable trash, but does not return its destination.
    pub destination: Option<PathBuf>,
}

#[cfg(target_os = "linux")]
pub(super) fn trash(
    path: &Path,
    _directory: bool,
    _identity: Identity,
) -> Result<TrashReceipt, FileError> {
    use gtk::gio::{self, prelude::FileExt};
    // https://docs.gtk.org/gio/method.File.trash.html
    // NOT_SUPPORTED is an error, never a request to call File.delete instead.
    gio::File::for_path(path)
        .trash(None::<&gio::Cancellable>)
        .map_err(|error| {
            let code = if error.matches(gio::IOErrorEnum::NotSupported) {
                "workspaceTrashUnsupported"
            } else {
                "workspaceTrashUnavailable"
            };
            FileError::new(code, error.to_string())
        })?;
    Ok(TrashReceipt { destination: None })
}

#[cfg(target_os = "macos")]
pub(super) fn trash(
    path: &Path,
    directory: bool,
    _identity: Identity,
) -> Result<TrashReceipt, FileError> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    // https://developer.apple.com/documentation/foundation/filemanager/trashitem(at:resultingitemurl:)
    // Foundation provides the real destination; no removeItem fallback is allowed.
    objc2::rc::autoreleasepool(|_| {
        let name = path.to_str().ok_or_else(|| {
            FileError::new(
                "workspaceTrashUnsupported",
                "Foundation path is not valid Unicode",
            )
        })?;
        let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(name), directory);
        let mut destination = None;
        NSFileManager::defaultManager()
            .trashItemAtURL_resultingItemURL_error(&url, Some(&mut destination))
            .map_err(|error| FileError::new("workspaceTrashUnavailable", error.to_string()))?;
        let destination = destination
            .and_then(|url| url.path())
            .map(|path| PathBuf::from(path.to_string()));
        if destination.is_none() {
            return Err(FileError::new(
                "workspaceTrashIncomplete",
                "Foundation returned no trash destination",
            ));
        }
        Ok(TrashReceipt { destination })
    })
}

#[cfg(windows)]
pub(super) fn trash(
    path: &Path,
    directory: bool,
    identity: Identity,
) -> Result<TrashReceipt, FileError> {
    super::trash_windows::trash(path, directory, identity)
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
pub(super) fn trash(
    _path: &Path,
    _directory: bool,
    _identity: Identity,
) -> Result<TrashReceipt, FileError> {
    Err(FileError::new(
        "workspaceTrashUnsupported",
        "no recovery-capable trash adapter for this system",
    ))
}
