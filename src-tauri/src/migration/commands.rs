// Main-window commands: choose the copied macOS data (a folder or one file),
// parse it read-only, and keep the before/after record that makes an import
// undoable. The chosen path never reaches the renderer.
use super::{
    backup::{ImportBackups, StoredBackup},
    drafts, plist_prefs,
    probe::{self, Role},
    report::{count, MacImportSource, SourceProblem},
    scripts,
};
use crate::{export::commands::label, files::FileError};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum PickKind {
    Folder,
    File,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MacImportPickRequest {
    kind: PickKind,
    locale: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MacImportBackupRequest {
    record: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MacImportUndoRequest {
    id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacImportBackupId {
    id: String,
}

fn main_window(window: &WebviewWindow) -> Result<(), FileError> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(FileError::new(
            "macImportUnavailable",
            "main window required",
        ))
    }
}

#[tauri::command(async)]
pub fn pick_mac_import_source(
    app: AppHandle,
    window: WebviewWindow,
    request: MacImportPickRequest,
) -> Result<Option<MacImportSource>, FileError> {
    main_window(&window)?;
    let dialog = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title(label(&request.locale, "app.mac_import.pick_title"));
    let picked = match request.kind {
        PickKind::Folder => dialog.blocking_pick_folder(),
        PickKind::File => dialog
            .add_filter(
                label(&request.locale, "app.mac_import.file_filter"),
                &["plist", "json"],
            )
            .blocking_pick_file(),
    };
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|error| FileError::new("macImportRead", error.to_string()))?;
    read_source(&path, request.kind).map(Some)
}

/// Parse everything that was found; one unreadable file never hides the others.
pub(crate) fn read_source(path: &Path, kind: PickKind) -> Result<MacImportSource, FileError> {
    let located = match kind {
        PickKind::Folder => probe::locate_directory(path),
        PickKind::File => probe::locate_file(path)?,
    };
    let mut source = MacImportSource {
        label: path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
        ..Default::default()
    };
    for role in &located.refused {
        source.problems.push(SourceProblem::new(
            role.source(),
            "macImportLink",
            "link or non-regular file",
        ));
    }
    let mut read = |role: Role| -> Option<Vec<u8>> {
        let path = located.get(role)?;
        match probe::read_limited(path) {
            Ok(bytes) => Some(bytes),
            Err(error) => {
                source
                    .problems
                    .push(SourceProblem::new(role.source(), error.code, error.detail));
                None
            }
        }
    };
    let preferences = read(Role::Preferences);
    let library = read(Role::Scripts);
    let session = read(Role::Session);
    let pipelines = read(Role::Pipelines);
    let annotations = [read(Role::Bookmarks), read(Role::Markers)];

    if let Some(bytes) = preferences {
        match plist_prefs::parse(&bytes, &mut source.ignored) {
            Ok((values, format)) => {
                source.formats.push(format!("plist({format})"));
                source.preferences = Some(values);
            }
            Err(error) => {
                source
                    .problems
                    .push(SourceProblem::new("preferences", error.code, error.detail))
            }
        }
    }
    if let Some(bytes) = library {
        match scripts::parse(&bytes) {
            Ok(parsed) => {
                source.formats.push("script-plugins(array)".into());
                source.scripts = Some(parsed);
            }
            Err(error) => {
                source
                    .problems
                    .push(SourceProblem::new("scripts", error.code, error.detail))
            }
        }
    }
    if let Some(bytes) = session {
        match drafts::parse(&bytes) {
            Ok(parsed) => {
                source.formats.push("open-tabs-session(object)".into());
                count(&mut source.ignored, "fileTabs", parsed.file_tabs);
                source.drafts = Some(parsed.drafts);
            }
            Err(error) => {
                source
                    .problems
                    .push(SourceProblem::new("session", error.code, error.detail))
            }
        }
    }
    if let Some(bytes) = pipelines {
        // Pipelines are not supported; only counted. The file is left untouched.
        let templates = serde_json::from_slice::<Value>(&bytes)
            .ok()
            .and_then(|value| value.as_array().map(Vec::len))
            .unwrap_or(1);
        count(&mut source.ignored, "pipelines", templates);
    }
    let files = annotations.iter().filter(|bytes| bytes.is_some()).count();
    count(&mut source.ignored, "annotations", files);
    if source.preferences.is_none()
        && source.scripts.is_none()
        && source.drafts.is_none()
        && source.problems.is_empty()
        && source.ignored.is_empty()
    {
        return Err(FileError::new(
            "macImportNothingFound",
            "no macOS edition data found",
        ));
    }
    Ok(source)
}

#[tauri::command(async)]
pub fn write_mac_import_backup(
    window: WebviewWindow,
    state: State<'_, ImportBackups>,
    request: MacImportBackupRequest,
) -> Result<MacImportBackupId, FileError> {
    main_window(&window)?;
    let id = state.write(request.record, chrono::Utc::now())?;
    Ok(MacImportBackupId { id })
}

#[tauri::command(async)]
pub fn read_mac_import_backup(
    window: WebviewWindow,
    state: State<'_, ImportBackups>,
) -> Result<Option<StoredBackup>, FileError> {
    main_window(&window)?;
    state.latest()
}

#[tauri::command(async)]
pub fn finish_mac_import_undo(
    window: WebviewWindow,
    state: State<'_, ImportBackups>,
    request: MacImportUndoRequest,
) -> Result<(), FileError> {
    main_window(&window)?;
    state.mark_undone(&request.id, chrono::Utc::now())
}
