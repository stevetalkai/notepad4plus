use super::{assets, drops, error, models::*, sessions::Saved, MarkdownImageState};
use crate::{
    clipboard::NativeClipboard,
    files::{FileError, FileSessions},
    markdown_preview,
};
use std::path::PathBuf;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

pub(super) fn main_window(window: &WebviewWindow) -> Result<(), FileError> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(error("markdownImageUnavailable"))
    }
}

/// The captured document must still be the same saved file.
pub(super) fn saved_document(files: &FileSessions, id: &str) -> Result<PathBuf, FileError> {
    let records = files
        .0
        .lock()
        .map_err(|_| error("markdownImageUnavailable"))?;
    let record = records
        .get(id)
        .ok_or_else(|| error("markdownImageUnsaved"))?;
    record.require_safe_path()?;
    if !record.path.is_absolute() {
        return Err(error("markdownImageUnsaved"));
    }
    Ok(record.path.clone())
}

#[tauri::command(async)]
pub fn pick_markdown_image(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, MarkdownImageState>,
    files: State<'_, FileSessions>,
    request: DocumentRequest,
) -> Result<PickResult, FileError> {
    main_window(&window)?;
    let markdown = saved_document(&files, &request.document_id)?;
    let title = markdown_preview::localized_label(
        &request.locale,
        "app.markdown_insert_image_panel_title",
    )?;
    let filter = markdown_preview::localized_label(&request.locale, "app.markdown_image_files")?;
    let mut dialog = app.dialog().file().set_parent(&window).set_title(title);
    if let Some(parent) = markdown.parent() {
        dialog = dialog.set_directory(parent);
    }
    let picked = dialog
        .add_filter(filter, &assets::SUPPORTED_EXTENSIONS)
        .blocking_pick_file();
    let Some(picked) = picked else {
        return Ok(PickResult::Cancelled);
    };
    let source = picked
        .into_path()
        .map_err(|_| error("markdownImageUnsupported"))?;
    if saved_document(&files, &request.document_id)? != markdown {
        return Err(error("markdownImageChanged"));
    }
    state
        .sessions
        .open_file(&request.document_id, &markdown, &source)
}

#[tauri::command(async)]
pub fn open_markdown_image_edit(
    window: WebviewWindow,
    state: State<'_, MarkdownImageState>,
    files: State<'_, FileSessions>,
    request: ExistingImageRequest,
) -> Result<PickResult, FileError> {
    main_window(&window)?;
    let markdown = saved_document(&files, &request.document_id)?;
    let parent = markdown
        .parent()
        .ok_or_else(|| error("markdownImageUnavailable"))?;
    let image = markdown_preview::local_path(&request.reference, parent)
        .ok_or_else(|| error("markdownImageUnsupported"))?;
    state
        .sessions
        .open_existing(&request.document_id, &markdown, &image)
}

#[tauri::command]
pub async fn read_markdown_clipboard_image(
    window: WebviewWindow,
    state: State<'_, MarkdownImageState>,
    files: State<'_, FileSessions>,
    clipboard: State<'_, NativeClipboard>,
    request: ClipboardImageRequest,
) -> Result<ClipboardImageResult, FileError> {
    main_window(&window)?;
    let image = crate::clipboard::read_image(&window, &clipboard)
        .await
        .map_err(|failure| FileError::new(failure.code, failure.detail))?;
    let Some(image) = image else {
        return Ok(ClipboardImageResult::None);
    };
    if !request.saved {
        // The original warns and does not paste the clipboard as text instead.
        return Ok(ClipboardImageResult::Unsaved);
    }
    let markdown = saved_document(&files, &request.document_id)?;
    let view = state
        .sessions
        .open_pasted(&request.document_id, &markdown, image)?;
    match view {
        PickResult::Edit(view) => Ok(ClipboardImageResult::Edit(view)),
        _ => Err(error("markdownImageUnavailable")),
    }
}

#[tauri::command(async)]
pub fn insert_markdown_image_original(
    window: WebviewWindow,
    state: State<'_, MarkdownImageState>,
    files: State<'_, FileSessions>,
    request: SessionRequest,
) -> Result<InsertResult, FileError> {
    main_window(&window)?;
    let markdown = saved_document(&files, &request.document_id)?;
    state
        .sessions
        .insert_original(&request.session_id, &request.document_id, &markdown)
}

#[tauri::command(async)]
pub fn save_markdown_image_edit(
    window: WebviewWindow,
    state: State<'_, MarkdownImageState>,
    files: State<'_, FileSessions>,
    request: SaveRequest,
) -> Result<SaveResult, FileError> {
    main_window(&window)?;
    let markdown = saved_document(&files, &request.document_id)?;
    match state.sessions.save(
        &request.session_id,
        &request.document_id,
        &markdown,
        request.quarter_turns,
        request.crop,
        request.size,
    )? {
        Saved::Inserted(result) => Ok(SaveResult::Inserted(result)),
        Saved::Replaced(file_name) => Ok(SaveResult::Replaced { file_name }),
    }
}

#[tauri::command]
pub fn cancel_markdown_image_edit(
    window: WebviewWindow,
    state: State<'_, MarkdownImageState>,
    request: SessionRequest,
) -> Result<(), FileError> {
    main_window(&window)?;
    state.sessions.cancel(&request.session_id);
    Ok(())
}

#[tauri::command(async)]
pub fn insert_dropped_markdown_images(
    window: WebviewWindow,
    state: State<'_, MarkdownImageState>,
    files: State<'_, FileSessions>,
    request: DropRequest,
) -> Result<InsertResult, FileError> {
    main_window(&window)?;
    let document_id = request
        .document_id
        .ok_or_else(|| error("markdownImageUnsaved"))?;
    let markdown = saved_document(&files, &document_id)?;
    let paths = state.drops.take(&request.drop_id)?;
    drops::insert(&markdown, &paths)
}

#[tauri::command]
pub fn open_dropped_files(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, MarkdownImageState>,
    request: DropRequest,
) -> Result<(), FileError> {
    main_window(&window)?;
    let paths = state.drops.take(&request.drop_id)?;
    crate::external_open::receive_paths(&app, paths);
    Ok(())
}

// “Replace with Local Source Image”: only a recorded upload whose source still exists.
#[tauri::command(async)]
pub fn find_markdown_hosted_source(
    window: WebviewWindow,
    state: State<'_, MarkdownImageState>,
    files: State<'_, FileSessions>,
    request: HostedSourceRequest,
) -> Result<LocalSource, FileError> {
    main_window(&window)?;
    let markdown = saved_document(&files, &request.document_id)?;
    let source = state
        .sources()?
        .source(&markdown, &request.hosted_url)?
        .ok_or_else(|| error("markdownHostedSourceNotFound"))?;
    if !source.source_file_path.exists() {
        return Err(error("markdownHostedSourceMissing"));
    }
    Ok(LocalSource {
        local_markdown_url: source.local_markdown_url,
    })
}
