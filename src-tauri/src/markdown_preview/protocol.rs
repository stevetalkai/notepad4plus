use super::{paths::error, state::MarkdownPreviewState};
use crate::files::FileSessions;
use tauri::{
    http::{header, Method, Request, Response, StatusCode},
    AppHandle, Manager,
};

pub(super) fn base_url() -> &'static str {
    #[cfg(windows)]
    {
        "http://markdown-image.localhost"
    }
    #[cfg(not(windows))]
    {
        "markdown-image://localhost"
    }
}

// Register "markdown-image" with register_asynchronous_uri_scheme_protocol.
// Clone context.app_handle()/webview_label(), then call this in spawn_blocking;
// do not perform disk reads on the GUI thread. No parent-directory endpoint.
pub fn protocol_response(
    app: &AppHandle,
    webview_label: &str,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    response(
        &app.state::<MarkdownPreviewState>(),
        &app.state::<FileSessions>(),
        webview_label,
        request,
    )
}
pub(super) fn response(
    state: &MarkdownPreviewState,
    files: &FileSessions,
    webview_label: &str,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    if webview_label != "main" {
        return failure(StatusCode::FORBIDDEN);
    }
    if !matches!(
        request.uri().host(),
        Some("localhost" | "markdown-image.localhost")
    ) {
        return failure(StatusCode::NOT_FOUND);
    }
    if request.method() != Method::GET && request.method() != Method::HEAD {
        return Response::builder()
            .status(StatusCode::METHOD_NOT_ALLOWED)
            .header(header::ALLOW, "GET, HEAD")
            .body(Vec::new())
            .expect("static response");
    }
    let parts: Vec<_> = request.uri().path().split('/').collect();
    if parts.len() != 3
        || !parts[0].is_empty()
        || request.uri().query().is_some()
        || uuid::Uuid::parse_str(parts[1]).is_err()
        || uuid::Uuid::parse_str(parts[2]).is_err()
    {
        return failure(StatusCode::NOT_FOUND);
    }
    let result = (|| {
        let context = state.context(parts[1], None)?;
        context.verify(files)?;
        let file = context.asset(parts[2])?;
        let mut file = file
            .lock()
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        let metadata = file.metadata()?;
        let mime = mime(&file.path);
        let body = if request.method() == Method::HEAD {
            Vec::new()
        } else {
            file.read(|| {})?
        };
        let length = if request.method() == Method::HEAD {
            if !super::paths::same_stamp(&metadata, &file.metadata()?) {
                return Err(error("markdownPreviewChanged"));
            }
            metadata.len()
        } else {
            body.len() as u64
        };
        context.verify(files)?;
        // Response creation also checks revocation after all file I/O.
        state.context(&context.id, Some(&context.request_id))?;
        Ok::<_, crate::files::FileError>((body, length, mime))
    })();
    match result {
        Ok((body, length, mime)) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, mime)
            .header(header::CONTENT_LENGTH, length.to_string())
            .header(header::CACHE_CONTROL, "no-store")
            .header("X-Content-Type-Options", "nosniff")
            .header(
                "Content-Security-Policy",
                "sandbox; default-src 'none'; img-src data:",
            )
            .body(body)
            .expect("static image response headers"),
        Err(error) => failure(match error.code {
            "markdownPreviewPermissionDenied" | "markdownPreviewLink" => StatusCode::FORBIDDEN,
            "markdownPreviewChanged" => StatusCode::GONE,
            "markdownPreviewUnavailable" => StatusCode::SERVICE_UNAVAILABLE,
            _ => StatusCode::NOT_FOUND,
        }),
    }
}
fn failure(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CACHE_CONTROL, "no-store")
        .body(Vec::new())
        .expect("static error response")
}
fn mime(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "png" | "apng" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "tif" | "tiff" => "image/tiff",
        "heic" => "image/heic",
        "heif" => "image/heif",
        _ => "application/octet-stream",
    }
}
