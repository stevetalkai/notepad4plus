use super::{
    defaults, merge,
    models::{
        invalid, resolve_selection, same_id, LibraryResponse, LibrarySaveRequest, PluginKind,
        SelectionPreference, StoredPlugin,
    },
    pinning,
    storage::{DataFile, MAX_LIBRARY_BYTES},
    LibraryPinningRequest,
};
use crate::files::FileError;
use serde::Serialize;
use std::{io::Write, path::PathBuf};

pub(super) struct Service {
    paths: Option<(PathBuf, PathBuf)>,
    loaded: Option<Loaded>,
}

struct Loaded {
    manifest: DataFile,
    preference: Option<DataFile>,
    preference_valid: bool,
    plugins: Vec<StoredPlugin>,
    selected_id: String,
}

impl Service {
    pub fn unconfigured() -> Self {
        Self {
            paths: None,
            loaded: None,
        }
    }

    pub fn new(manifest: PathBuf, preference: PathBuf) -> Self {
        Self {
            paths: Some((manifest, preference)),
            loaded: None,
        }
    }

    pub fn configure(&mut self, manifest: PathBuf, preference: PathBuf) -> Result<(), FileError> {
        if self.paths.is_some() {
            return Err(unavailable("script library already configured"));
        }
        if !manifest.is_absolute() || !preference.is_absolute() || manifest == preference {
            return Err(unavailable("two distinct absolute storage files required"));
        }
        self.paths = Some((manifest, preference));
        Ok(())
    }

    /// An explicit load is also the retry operation. Bad storage is never overwritten.
    pub fn load(&mut self, locale: &str) -> Result<LibraryResponse, FileError> {
        let defaults = defaults::plugins(locale)?;
        self.loaded = None;
        let attempt = self.load_valid(&defaults);
        match attempt {
            Ok((loaded, warning)) => {
                let response = response(&loaded, warning)?;
                self.loaded = Some(loaded);
                Ok(response)
            }
            Err(warning) => {
                let draft = defaults
                    .into_iter()
                    .filter(|plugin| plugin.id == defaults::DRAFT_ID)
                    .collect::<Vec<_>>();
                Ok(LibraryResponse {
                    selected_id: defaults::DRAFT_ID.to_owned(),
                    plugins: defaults::response_plugins(&draft)?,
                    version: None,
                    writable: false,
                    warning: Some(warning),
                })
            }
        }
    }

    fn load_valid(
        &self,
        defaults: &[StoredPlugin],
    ) -> Result<(Loaded, Option<FileError>), FileError> {
        let (manifest_path, preference_path) = self
            .paths
            .as_ref()
            .ok_or_else(|| unavailable("script library is not configured"))?;
        if !manifest_path.is_absolute()
            || !preference_path.is_absolute()
            || manifest_path == preference_path
        {
            return Err(unavailable("distinct storage files required"));
        }
        let (mut manifest, original) = DataFile::open(manifest_path)?;
        let persisted: Vec<StoredPlugin> = match &original {
            Some(bytes) => {
                serde_json::from_slice(bytes).map_err(|error| invalid(error.to_string()))?
            }
            None => Vec::new(),
        };
        let plugins = merge::merge(defaults.to_vec(), persisted)?;
        // Main loadPlugins persists its merged defaults and legacy pin migration.
        let canonical = serialize(&plugins)?;
        if original.as_deref() != Some(canonical.as_slice()) {
            manifest.write(&canonical)?;
        }
        let (preference, preference_valid, stored_selection, warning) =
            match DataFile::open(preference_path) {
                Ok((file, None)) => (Some(file), true, None, None),
                Ok((file, Some(bytes))) => {
                    match serde_json::from_slice::<SelectionPreference>(&bytes) {
                        Ok(value) => (Some(file), true, Some(value.selected_id), None),
                        Err(error) => (
                            Some(file),
                            false,
                            None,
                            Some(selection_error("scriptLibrarySelectionRead", error)),
                        ),
                    }
                }
                Err(error) => (
                    None,
                    false,
                    None,
                    Some(selection_error("scriptLibrarySelectionRead", error.detail)),
                ),
            };
        let selected_id = resolve_selection(&plugins, stored_selection.as_deref());
        Ok((
            Loaded {
                manifest,
                preference,
                preference_valid,
                plugins,
                selected_id,
            },
            warning,
        ))
    }

    pub fn save(&mut self, request: LibrarySaveRequest) -> Result<LibraryResponse, FileError> {
        let defaults = defaults::plugins(&request.locale)?;
        let loaded = self
            .loaded
            .as_mut()
            .ok_or_else(|| unavailable("load the script library before saving"))?;
        if request.version != loaded.manifest.version() {
            return Err(FileError::new(
                "scriptLibraryChanged",
                "client script-library version is stale; reload required",
            ));
        }
        let mut supplied = request.plugins;
        // The full-library source protocol is not a pinning authorization interface.
        pinning::retain_confirmed(&mut supplied, &loaded.plugins);
        // Older clients omit unknown metadata, but must not erase it from known user entries.
        for plugin in supplied
            .iter_mut()
            .filter(|plugin| plugin.kind == PluginKind::User)
        {
            if let Some(previous) = loaded.plugins.iter().find(|previous| {
                same_id(&previous.id, &plugin.id) && previous.kind == PluginKind::User
            }) {
                let mut extra = previous.extra.clone();
                extra.append(&mut plugin.extra);
                plugin.extra = extra;
            }
        }
        let mut plugins = merge::merge_for_save(defaults, supplied)?;
        pinning::retain_confirmed(&mut plugins, &loaded.plugins);
        let selected_id = plugins
            .iter()
            .find(|plugin| same_id(&plugin.id, &request.selected_id))
            .map(|plugin| plugin.id.clone())
            .ok_or_else(|| invalid("selected script is absent from the submitted library"))?;
        persist(loaded, plugins, selected_id)
    }

    pub fn change_pinning(
        &mut self,
        request: LibraryPinningRequest,
    ) -> Result<LibraryResponse, FileError> {
        let localized = defaults::plugins(&request.locale)?;
        let loaded = self
            .loaded
            .as_mut()
            .ok_or_else(|| unavailable("load the script library before changing pinning"))?;
        if request.version != loaded.manifest.version() {
            return Err(FileError::new(
                "scriptLibraryChanged",
                "client script-library version is stale; reload required",
            ));
        }
        loaded.manifest.check_expected()?;
        if !loaded.manifest.writable() || loaded.manifest.version().is_none() {
            return Err(unavailable("confirmed writable library required"));
        }
        // Do not merge initial defaults here: those would reset built-in pinnedAt.
        let mut plugins = loaded.plugins.clone();
        pinning::apply(&mut plugins, &request.id, request.action)?;
        for plugin in &mut plugins {
            if plugin.kind == PluginKind::BuiltIn || plugin.id == defaults::DRAFT_ID {
                if let Some(label) = localized.iter().find(|p| p.id == plugin.id) {
                    plugin.name.clone_from(&label.name);
                    plugin.summary.clone_from(&label.summary);
                }
            }
        }
        let selected_id = loaded.selected_id.clone();
        persist(loaded, plugins, selected_id)
    }

    pub fn export_snapshot(
        &self,
        id: &str,
        version: Option<&str>,
        locale: &str,
    ) -> Result<StoredPlugin, FileError> {
        let localized = defaults::plugins(locale)?;
        let loaded = self.loaded.as_ref().ok_or_else(|| {
            FileError::new(
                "scriptLibraryUnavailable",
                "load a confirmed library before exporting",
            )
        })?;
        if !loaded.manifest.writable() || loaded.manifest.version().is_none() {
            return Err(FileError::new(
                "scriptLibraryUnavailable",
                "confirmed writable library required",
            ));
        }
        if loaded.manifest.version().as_deref() != version {
            return Err(FileError::new(
                "scriptLibraryChanged",
                "script library version changed before export",
            ));
        }
        loaded.manifest.check_expected()?;
        let mut plugin = loaded
            .plugins
            .iter()
            .find(|plugin| same_id(&plugin.id, id))
            .cloned()
            .ok_or_else(|| {
                FileError::new(
                    "scriptLibraryUnavailable",
                    "script not found in confirmed library",
                )
            })?;
        if plugin.kind != PluginKind::User {
            return Err(FileError::new(
                "scriptPackageUserOnly",
                "save a user copy before exporting a built-in script",
            ));
        }
        if plugin.id == defaults::DRAFT_ID {
            let draft = &localized[0];
            plugin.name.clone_from(&draft.name);
            plugin.summary.clone_from(&draft.summary);
        }
        Ok(plugin)
    }
}

fn persist(
    loaded: &mut Loaded,
    plugins: Vec<StoredPlugin>,
    selected_id: String,
) -> Result<LibraryResponse, FileError> {
    let bytes = serialize(&plugins)?;
    let preference_bytes = serialize(&SelectionPreference {
        selected_id: selected_id.clone(),
    })?;
    // Primary failure preserves the confirmed in-memory library. An uncertain physical
    // commit poisons DataFile, requiring a fresh load before any further write.
    loaded.manifest.write(&bytes)?;
    loaded.plugins = plugins;
    loaded.selected_id = resolve_selection(&loaded.plugins, Some(&loaded.selected_id));
    let preference_result = if loaded.preference_valid {
        match loaded.preference.as_mut() {
            Some(preference) => preference.write(&preference_bytes),
            None => Err(unavailable("selection storage unavailable")),
        }
    } else {
        Err(unavailable(
            "invalid selection storage is preserved; repair and reload required",
        ))
    };
    let warning = match preference_result {
        Ok(()) => {
            loaded.selected_id = selected_id;
            None
        }
        Err(error) => Some(selection_error("scriptLibrarySelectionWrite", error.detail)),
    };
    response(loaded, warning)
}

fn response(loaded: &Loaded, warning: Option<FileError>) -> Result<LibraryResponse, FileError> {
    Ok(LibraryResponse {
        plugins: defaults::response_plugins(&loaded.plugins)?,
        selected_id: loaded.selected_id.clone(),
        version: loaded.manifest.version(),
        writable: loaded.manifest.writable(),
        warning,
    })
}

fn selection_error(code: &'static str, detail: impl ToString) -> FileError {
    FileError::new(code, detail.to_string())
}
fn unavailable(detail: impl Into<String>) -> FileError {
    FileError::new("scriptLibraryUnavailable", detail)
}

fn serialize(value: &impl Serialize) -> Result<Vec<u8>, FileError> {
    let mut output = LimitedBytes {
        bytes: Vec::new(),
        exceeded: false,
    };
    let result = serde_json::to_writer_pretty(&mut output, value);
    if output.exceeded {
        return Err(FileError::new(
            "scriptLibraryTooLarge",
            "serialized library exceeds 64 MiB",
        ));
    }
    result.map_err(|error| invalid(error.to_string()))?;
    Ok(output.bytes)
}

struct LimitedBytes {
    bytes: Vec<u8>,
    exceeded: bool,
}

impl Write for LimitedBytes {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        if bytes.len() > MAX_LIBRARY_BYTES as usize - self.bytes.len() {
            self.exceeded = true;
            return Err(std::io::Error::other("library byte limit"));
        }
        self.bytes.extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
