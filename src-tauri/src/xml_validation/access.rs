use crate::files::FileError;
use tauri::WebviewWindow;

pub(super) fn main_window(window: &WebviewWindow) -> Result<(), FileError> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(unavailable())
    }
}
pub(super) fn unavailable() -> FileError {
    FileError::new("unavailable", "")
}
pub(super) fn changed() -> FileError {
    FileError::new("cancelled", "")
}
