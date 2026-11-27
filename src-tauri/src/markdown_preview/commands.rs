use super::{
    image_copy, localization,
    models::*,
    paths::{error, AssetFile},
    state::{MarkdownPreviewState, RegisteredImage},
};
use crate::{
    clipboard::NativeClipboard,
    files::{FileError, FileSessions},
};
use std::sync::Mutex;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

fn main_window(window: &WebviewWindow) -> Result<(), FileError> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(error("markdownPreviewUnavailable"))
    }
}

#[tauri::command(async)]
pub fn open_markdown_external_url(window: WebviewWindow, url: String) -> Result<(), FileError> {
    main_window(&window)?;
    super::external::open_external(&window, &url)
}

#[tauri::command(async)]
pub fn prepare_markdown_preview_assets(
    window: WebviewWindow,
    state: State<'_, MarkdownPreviewState>,
    files: State<'_, FileSessions>,
    request: PrepareRequest,
) -> Result<AssetResponse, FileError> {
    main_window(&window)?;
    // Validate that the application-language selector uses an available label.
    localization::label(&request.locale, "app.request_read_permission")?;
    state.prepare(&files, &request)
}

#[tauri::command(async)]
pub fn authorize_markdown_preview_directory(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, MarkdownPreviewState>,
    files: State<'_, FileSessions>,
    request: AuthorizeRequest,
) -> Result<AssetResponse, FileError> {
    main_window(&window)?;
    let context = state.context(&request.context_id, Some(&request.request_id))?;
    let _choice = context.choose(&files)?;
    let Some((suggested, image, reference)) = context.permission_candidate()? else {
        return context.response(false);
    };
    let title = localization::label(&request.locale, "app.request_read_permission")?;
    let authorize = localization::label(&request.locale, "app.authorize")?;
    let cancel = localization::label(&request.locale, "app.cancel")?;
    let message = localization::label(&request.locale, "app.markdown_preview_image_unreadable")?
        .replace("{reference}", &reference);
    context.verify(&files)?;
    // The cross-platform directory selector cannot show the explanation itself.
    // Like the XML picker, use a parented explanation before the real selector.
    if !app
        .dialog()
        .message(message)
        .parent(&window)
        .title(&title)
        .buttons(MessageDialogButtons::OkCancelCustom(authorize, cancel))
        .blocking_show()
    {
        context.verify(&files)?;
        return context.response(true);
    }
    context.verify(&files)?;
    let selected = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title(title)
        .set_directory(suggested)
        .blocking_pick_folder();
    context.verify(&files)?;
    let Some(selected) = selected else {
        return context.response(true);
    };
    let selected = selected
        .into_path()
        .map_err(|_| error("markdownPreviewUnavailable"))?;
    // A failed selection never publishes new URLs or replaces another context.
    context.grant(&files, &selected, &image)?;
    context.response(false)
}

#[tauri::command]
pub fn release_markdown_preview_assets(
    window: WebviewWindow,
    state: State<'_, MarkdownPreviewState>,
    request: ContextRequest,
) -> Result<(), FileError> {
    main_window(&window)?;
    state.release(&request.context_id, &request.request_id)
}

#[tauri::command(async)]
pub fn check_markdown_local_resources(
    window: WebviewWindow,
    files: State<'_, FileSessions>,
    request: LocalResourceRequest,
) -> Result<LocalResourceResponse, FileError> {
    main_window(&window)?;
    super::resource_check::check(&files, &request)
}

// Canvas pixels may come from an earlier read: a local image must still match
// the metadata registered for this render before and after the native read.
fn local_image_bytes(
    file: &Mutex<AssetFile>,
    rendered: Option<&str>,
) -> Result<Vec<u8>, FileError> {
    let mut file = file
        .lock()
        .map_err(|_| error("markdownPreviewUnavailable"))?;
    let metadata = file.registered_metadata()?;
    let bytes = match rendered {
        Some(rendered) => image_copy::data_image(rendered)?,
        None if metadata.len() > image_copy::MAX_BYTES as u64 => {
            return Err(error("markdownPreviewUnavailable"))
        }
        None => file.read(|| {})?,
    };
    file.registered_metadata()?;
    Ok(bytes)
}

async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, FileError> + Send + 'static,
) -> Result<T, FileError> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|_| error("markdownPreviewUnavailable"))?
}

#[tauri::command]
pub async fn copy_markdown_preview_image(
    window: WebviewWindow,
    state: State<'_, MarkdownPreviewState>,
    files: State<'_, FileSessions>,
    clipboard: State<'_, NativeClipboard>,
    request: CopyImageRequest,
) -> Result<CopyImageResponse, FileError> {
    main_window(&window)?;
    let context = state.context(&request.context_id, Some(&request.request_id))?;
    context.verify(&files)?;
    let rendered = request.rendered_data_url;
    let bytes = match context.image_source(&request.reference)? {
        RegisteredImage::Local(file) => {
            blocking(move || local_image_bytes(&file, rendered.as_deref())).await?
        }
        RegisteredImage::Public(_) if rendered.is_some() => {
            image_copy::data_image(rendered.as_deref().unwrap_or_default())?
        }
        RegisteredImage::Public(url) if url.starts_with("data:") => image_copy::data_image(&url)?,
        RegisteredImage::Public(url) => image_copy::fetch(&url).await?,
    };
    let image = blocking(move || image_copy::decode(&bytes)).await?;
    // The render can be replaced or closed while a remote request is pending.
    state.context(&context.id, Some(&context.request_id))?;
    context.verify(&files)?;
    let (width, height) = image.dimensions();
    crate::clipboard::write_image(&window, &clipboard, image)
        .await
        .map_err(|_| error("markdownPreviewUnavailable"))?;
    Ok(CopyImageResponse {
        copied: true,
        width,
        height,
    })
}

#[tauri::command(async)]
pub fn reveal_markdown_preview_image(
    window: WebviewWindow,
    state: State<'_, MarkdownPreviewState>,
    files: State<'_, FileSessions>,
    request: ImageRequest,
) -> Result<RevealImageResponse, FileError> {
    main_window(&window)?;
    let context = state.context(&request.context_id, Some(&request.request_id))?;
    context.verify(&files)?;
    let RegisteredImage::Local(file) = context.image_source(&request.reference)? else {
        return Err(error("markdownPreviewUnavailable"));
    };
    let recheck = || {
        state.context(&context.id, Some(&context.request_id))?;
        context.verify(&files)?;
        file.lock()
            .map_err(|_| error("markdownPreviewUnavailable"))?
            .registered_metadata()
            .map(|_| ())
    };
    recheck()?;
    let path = file
        .lock()
        .map_err(|_| error("markdownPreviewUnavailable"))?
        .path
        .clone();
    let mode = crate::workspace::show_in_file_manager(&path, false, &recheck)?;
    Ok(RevealImageResponse { mode })
}
