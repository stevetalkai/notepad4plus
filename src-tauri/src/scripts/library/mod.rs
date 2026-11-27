mod defaults;
mod merge;
mod models;
mod pinning;
pub(crate) use pinning::PIN_LIMIT;
mod platform;
mod service;
pub(crate) mod storage;

use crate::files::FileError;
pub use models::{
    LibraryLoadRequest, LibraryPlugin, LibraryResponse, LibrarySaveRequest, PluginCategory,
    PluginKind, StoredPlugin,
};
pub use pinning::{LibraryPinningRequest, PinningAction};
use std::{path::PathBuf, sync::Mutex};

pub struct ScriptLibrary(Mutex<service::Service>);

impl Default for ScriptLibrary {
    fn default() -> Self {
        Self(Mutex::new(service::Service::unconfigured()))
    }
}

impl ScriptLibrary {
    pub fn new(manifest: PathBuf, preference: PathBuf) -> Self {
        Self(Mutex::new(service::Service::new(manifest, preference)))
    }

    pub fn configure(&self, manifest: PathBuf, preference: PathBuf) -> Result<(), FileError> {
        self.0
            .lock()
            .map_err(|_| unavailable())?
            .configure(manifest, preference)
    }

    pub fn load(&self, request: LibraryLoadRequest) -> Result<LibraryResponse, FileError> {
        self.0
            .lock()
            .map_err(|_| unavailable())?
            .load(&request.locale)
    }

    pub fn save(&self, request: LibrarySaveRequest) -> Result<LibraryResponse, FileError> {
        self.0.lock().map_err(|_| unavailable())?.save(request)
    }

    pub fn change_pinning(
        &self,
        request: LibraryPinningRequest,
    ) -> Result<LibraryResponse, FileError> {
        self.0
            .lock()
            .map_err(|_| unavailable())?
            .change_pinning(request)
    }

    /// Return an owned, confirmed snapshot. No library lock survives this method.
    pub(crate) fn export_snapshot(
        &self,
        id: &str,
        version: Option<&str>,
        locale: &str,
    ) -> Result<StoredPlugin, FileError> {
        self.0
            .lock()
            .map_err(|_| unavailable())?
            .export_snapshot(id, version, locale)
    }
}

/// Create/open application storage through the existing no-link directory checks.
pub(crate) fn storage_directory(
    path: &std::path::Path,
) -> Result<(PathBuf, cap_std::fs::Dir), FileError> {
    storage::prepare_parent(path)
}

/// Narrow reuse of the same held-directory identity and byte-version checks for packages.
/// Opening never creates a missing parent; package import remains a read-only operation.
pub(crate) struct PackageFile(storage::DataFile);

impl PackageFile {
    pub(crate) fn open(path: &std::path::Path) -> Result<(Self, Option<Vec<u8>>), FileError> {
        storage::DataFile::open_existing_parent(path).map(|(file, bytes)| (Self(file), bytes))
    }

    pub(crate) fn write(&mut self, bytes: &[u8]) -> Result<(), FileError> {
        self.0.write(bytes)
    }

    #[cfg(test)]
    pub(crate) fn write_before_commit(
        &mut self,
        bytes: &[u8],
        hook: impl FnOnce(&std::path::Path) -> Result<(), FileError>,
    ) -> Result<(), FileError> {
        self.0.write_with_hook(bytes, hook)
    }
}

#[tauri::command]
pub fn load_script_library(
    state: tauri::State<'_, ScriptLibrary>,
    request: LibraryLoadRequest,
) -> Result<LibraryResponse, FileError> {
    state.load(request)
}

#[tauri::command]
pub fn save_script_library(
    state: tauri::State<'_, ScriptLibrary>,
    request: LibrarySaveRequest,
) -> Result<LibraryResponse, FileError> {
    state.save(request)
}

#[tauri::command]
pub fn change_script_pinning(
    state: tauri::State<'_, ScriptLibrary>,
    window: tauri::WebviewWindow,
    request: LibraryPinningRequest,
) -> Result<LibraryResponse, FileError> {
    pinning::main_window(window.label())?;
    state.change_pinning(request)
}

fn unavailable() -> FileError {
    FileError::new(
        "scriptLibraryUnavailable",
        "script-library state lock unavailable",
    )
}

#[cfg(test)]
mod merge_tests;
#[cfg(test)]
mod pinning_tests;
#[cfg(test)]
mod service_tests;
#[cfg(test)]
mod storage_tests;
