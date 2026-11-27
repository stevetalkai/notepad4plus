use super::{
    history_commands::remember_recent, recent::RecentFiles, storage, DocumentFile, FileError,
    FileSessions,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

pub(super) fn check_window(window: &WebviewWindow) -> Result<(), FileError> {
    if window.label() != "main" {
        return Err(FileError::new("permission", "main window required"));
    }
    Ok(())
}

#[derive(Serialize)]
pub struct OpenResult {
    documents: Vec<DocumentFile>,
    errors: Vec<FileError>,
}

#[tauri::command(async)]
pub fn open_documents(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    recent: State<'_, RecentFiles>,
) -> Result<OpenResult, FileError> {
    check_window(&window)?;
    let paths = app
        .dialog()
        .file()
        .set_parent(&window)
        .blocking_pick_files()
        .unwrap_or_default();
    let mut result = OpenResult {
        documents: vec![],
        errors: vec![],
    };
    for path in paths {
        let opened = (|| {
            let path = path
                .into_path()
                .map_err(|error| FileError::new("path", error.to_string()))?;
            let (record, text) = storage::read_document(&path, None)?;
            remember_recent(&recent, &record.path);
            super::opened::register(&state, record, text)
        })();
        match opened {
            Ok(document) => result.documents.push(document),
            Err(error) => result.errors.push(error),
        }
    }
    Ok(result)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveRequest {
    id: String,
    text: String,
    name: String,
    save_as: bool,
    encoding: String,
    version: Option<String>,
}

#[tauri::command(async)]
pub fn save_document(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    recent: State<'_, RecentFiles>,
    snapshots: State<'_, super::snapshots::FileSnapshots>,
    request: SaveRequest,
) -> Result<Option<DocumentFile>, FileError> {
    check_window(&window)?;
    let records = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?;
    let previous = records.get(&request.id).cloned();
    // Never write the empty editor text of a view-only image over the image.
    if previous
        .as_ref()
        .is_some_and(|record| super::preview_only::is_preview_only(&record.path))
    {
        return Err(FileError::new("readOnlyInEditor", &request.name));
    }
    let needs_dialog = request.save_as || previous.is_none();
    // Never hold the shared file state while a user is choosing a destination.
    drop(records);
    let path = if needs_dialog {
        let mut dialog = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_file_name(&request.name);
        if let Some(record) = &previous {
            if let Some(parent) = record.path.parent() {
                dialog = dialog.set_directory(parent);
            }
        }
        dialog
            .blocking_save_file()
            .map(|path| {
                storage::destination(
                    &path
                        .into_path()
                        .map_err(|error| FileError::new("path", error.to_string()))?,
                )
            })
            .transpose()?
    } else {
        Some(previous.as_ref().unwrap().path.clone())
    };
    let document = save_to_path(&state, &snapshots, request, path, needs_dialog)?;
    if let Some(document) = &document {
        remember_recent(&recent, std::path::Path::new(&document.path));
    }
    Ok(document)
}

pub fn save_to_path(
    state: &FileSessions,
    snapshots: &super::snapshots::FileSnapshots,
    request: SaveRequest,
    path: Option<std::path::PathBuf>,
    needs_dialog: bool,
) -> Result<Option<DocumentFile>, FileError> {
    let Some(path) = path else {
        return Ok(None);
    };
    let mut records = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?;
    // A workspace rename may complete after the command captured its old path. Ordinary
    // Save follows the registered document under this lock; it must never recreate that path.
    let path = if needs_dialog {
        path
    } else {
        let record = records
            .get(&request.id)
            .ok_or_else(|| FileError::new("missingDocument", &request.id))?;
        record.require_safe_path()?;
        if request.version.as_deref() != Some(&record.version) {
            return Err(FileError::new(
                "externalChange",
                record.path.to_string_lossy(),
            ));
        }
        record.path.clone()
    };
    if records
        .iter()
        .any(|(id, record)| id != &request.id && record.path == path)
    {
        return Err(FileError::new("alreadyOpen", path.to_string_lossy()));
    }
    let encoding = request.encoding;
    let expected = if let Some(record) = records
        .get(&request.id)
        .filter(|record| record.path == path)
    {
        if request.version.as_deref() != Some(&record.version) {
            return Err(FileError::new("externalChange", path.to_string_lossy()));
        }
        Some(record.version.clone())
    } else {
        storage::current_version(&path)?
    };
    let written = if needs_dialog {
        // Match main: first Save/Save As does not create a history entry.
        storage::write_document(&path, &request.text, &encoding, expected.as_deref())?
    } else {
        super::snapshots::write_document_with_history(
            snapshots,
            &path,
            &request.text,
            &encoding,
            expected.as_deref(),
        )?
    };
    let record = super::FileRecord {
        path_uncertain: false,
        path_uncertain_code: "workspaceRenameIncomplete",
        path,
        encoding,
        version: written.version,
        bom: written.bom,
        stream: None,
        saved_text: request.text.into(),
    };
    let document = DocumentFile::from_record(request.id.clone(), &record, String::new());
    records.insert(request.id, record);
    Ok(Some(document))
}

#[tauri::command(async)]
pub fn release_document(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    disk: State<'_, super::disk_state::DiskState>,
    id: String,
    remember: bool,
) -> Result<(), FileError> {
    check_window(&window)?;
    release(&state, &disk, &id, remember)
}

pub(crate) fn release(
    state: &FileSessions,
    disk: &super::disk_state::DiskState,
    id: &str,
    remember: bool,
) -> Result<(), FileError> {
    let record = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?
        .remove(id);
    disk.0
        .lock()
        .map_err(|_| FileError::new("state", "disk state unavailable"))?
        .forget(id);
    if let Some(record) = record.filter(|_| remember) {
        let mut closed = state
            .1
            .lock()
            .map_err(|_| FileError::new("state", "closed files unavailable"))?;
        closed.push_back((id.into(), record.path));
        if closed.len() > 10 {
            closed.pop_front();
        }
    }
    Ok(())
}
