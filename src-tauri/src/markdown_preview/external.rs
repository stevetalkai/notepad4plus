use crate::files::FileError;
use tauri::WebviewWindow;

fn invalid() -> FileError {
    FileError::new("markdownExternalURLInvalid", "")
}
fn unavailable() -> FileError {
    FileError::new("markdownExternalURLUnavailable", "")
}
pub(super) fn validate(value: &str) -> Result<reqwest::Url, FileError> {
    if value.chars().any(char::is_control) {
        return Err(invalid());
    }
    let url = reqwest::Url::parse(value).map_err(|_| invalid())?;
    match url.scheme() {
        "http" | "https" if url.host_str().is_some_and(|host| !host.is_empty()) => Ok(url),
        "mailto" if !url.path().is_empty() => Ok(url),
        _ => Err(invalid()),
    }
}

pub(super) fn open_external(window: &WebviewWindow, url: &str) -> Result<(), FileError> {
    if window.label() != "main" {
        return Err(unavailable());
    }
    let url = validate(url)?;
    open(window, url.as_str())
}

#[cfg(target_os = "linux")]
fn open(_window: &WebviewWindow, value: &str) -> Result<(), FileError> {
    gtk::gio::AppInfo::launch_default_for_uri(value, None::<&gtk::gio::AppLaunchContext>)
        .map_err(|_| unavailable())
}
#[cfg(target_os = "macos")]
fn open(_window: &WebviewWindow, value: &str) -> Result<(), FileError> {
    // Development platform only. A separate literal argument, never shell text.
    let status = std::process::Command::new("/usr/bin/open")
        .arg(value)
        .status()
        .map_err(|_| unavailable())?;
    if status.success() {
        Ok(())
    } else {
        Err(unavailable())
    }
}
#[cfg(windows)]
fn open(window: &WebviewWindow, value: &str) -> Result<(), FileError> {
    use windows::{
        core::{w, PCWSTR},
        Win32::{
            Foundation::HWND,
            UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        },
    };
    let hwnd = window.hwnd().map_err(|_| unavailable())?;
    let value: Vec<u16> = value.encode_utf16().chain(Some(0)).collect();
    // ShellExecute receives the URL as a file/URI parameter, not a command line.
    let result = unsafe {
        ShellExecuteW(
            Some(HWND(hwnd.0 as _)),
            w!("open"),
            PCWSTR(value.as_ptr()),
            None,
            None,
            SW_SHOWNORMAL,
        )
    };
    if result.0 as isize > 32 {
        Ok(())
    } else {
        Err(unavailable())
    }
}
#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn open(_window: &WebviewWindow, _value: &str) -> Result<(), FileError> {
    Err(unavailable())
}
