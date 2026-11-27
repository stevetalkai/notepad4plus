use super::{
    annotation_models::{
        AnnotationClearRequest, AnnotationOpenRequest, AnnotationReadRequest, AnnotationSnapshot,
        AnnotationWriteRequest,
    },
    commands::check_window,
    WorkspaceSessions,
};
use crate::files::{
    history_commands::remember_recent, recent::RecentFiles, DocumentFile, FileError, FileSessions,
};
use tauri::{State, WebviewWindow};

#[tauri::command(async)]
pub fn read_workspace_annotations(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    documents: State<'_, FileSessions>,
    request: AnnotationReadRequest,
) -> Result<AnnotationSnapshot, FileError> {
    check_window(&window)?;
    state.read_annotations(&documents, &request.workspace_id)
}

#[tauri::command(async)]
pub fn write_document_annotations(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    documents: State<'_, FileSessions>,
    request: AnnotationWriteRequest,
) -> Result<AnnotationSnapshot, FileError> {
    check_window(&window)?;
    state.write_annotations(&documents, request, false)
}

#[tauri::command(async)]
pub fn move_document_annotations(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    documents: State<'_, FileSessions>,
    request: AnnotationWriteRequest,
) -> Result<AnnotationSnapshot, FileError> {
    check_window(&window)?;
    state.write_annotations(&documents, request, true)
}

#[tauri::command(async)]
pub fn clear_workspace_bookmarks(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    documents: State<'_, FileSessions>,
    request: AnnotationClearRequest,
) -> Result<AnnotationSnapshot, FileError> {
    check_window(&window)?;
    state.clear_annotation_bookmarks(&documents, request)
}

#[tauri::command(async)]
pub fn retry_workspace_annotations(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    documents: State<'_, FileSessions>,
    request: AnnotationClearRequest,
) -> Result<AnnotationSnapshot, FileError> {
    check_window(&window)?;
    state.retry_annotation_persistence(&documents, request)
}

#[tauri::command(async)]
pub fn open_workspace_annotation(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    documents: State<'_, FileSessions>,
    recent: State<'_, RecentFiles>,
    request: AnnotationOpenRequest,
) -> Result<DocumentFile, FileError> {
    check_window(&window)?;
    let document = state.open_annotation(&documents, &request.workspace_id, &request.record_id)?;
    let path = documents
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?
        .get(&document.id)
        .map(|file| file.path.clone());
    if let Some(path) = path {
        remember_recent(&recent, &path);
    }
    Ok(document)
}
