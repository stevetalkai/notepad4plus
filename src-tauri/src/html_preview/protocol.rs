use super::{HtmlPreviewState, MAX_RESOURCE_BYTES};
use cap_std::fs::Dir;
use std::{io::Read, path::PathBuf};
use tauri::{
    http::{header, Method, Request, Response, StatusCode},
    AppHandle, Manager,
};

// Preview content always runs with an opaque origin, even if a frame attribute
// were removed: it cannot read the app page or call its native commands.
const SANDBOX: &str = "sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads";

pub fn protocol_response(
    app: &AppHandle,
    webview_label: &str,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    response(&app.state::<HtmlPreviewState>(), webview_label, request)
}

fn failure(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CACHE_CONTROL, "no-store")
        .body(Vec::new())
        .expect("static error response")
}

fn decode(segment: &str) -> Option<String> {
    let bytes = segment.as_bytes();
    let mut output = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] == b'%' {
            let hex = segment.get(at + 1..at + 3)?;
            output.push(u8::from_str_radix(hex, 16).ok()?);
            at += 3;
        } else {
            output.push(bytes[at]);
            at += 1;
        }
    }
    String::from_utf8(output).ok()
}

/// Relative path inside the preview folder; never absolute, `..` or empty.
fn relative(segments: &[&str]) -> Option<PathBuf> {
    let mut path = PathBuf::new();
    for segment in segments {
        let name = decode(segment)?;
        if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', '\0']) {
            return None;
        }
        #[cfg(windows)]
        if name.contains(':') {
            return None;
        }
        path.push(name);
    }
    (!path.as_os_str().is_empty()).then_some(path)
}

fn read(root: &Dir, path: &PathBuf, head: bool) -> Result<(Vec<u8>, u64), StatusCode> {
    // cap-std refuses every path, including a link target, outside the folder.
    let mut file = root.open(path).map_err(|error| match error.kind() {
        std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory => StatusCode::NOT_FOUND,
        _ => StatusCode::FORBIDDEN,
    })?;
    let metadata = file.metadata().map_err(|_| StatusCode::FORBIDDEN)?;
    if !metadata.is_file() {
        return Err(StatusCode::NOT_FOUND);
    }
    if metadata.len() > MAX_RESOURCE_BYTES {
        return Err(StatusCode::PAYLOAD_TOO_LARGE);
    }
    if head {
        return Ok((Vec::new(), metadata.len()));
    }
    let mut bytes = Vec::new();
    (&mut file)
        .take(MAX_RESOURCE_BYTES)
        .read_to_end(&mut bytes)
        .map_err(|_| StatusCode::FORBIDDEN)?;
    let length = bytes.len() as u64;
    Ok((bytes, length))
}

pub(super) fn response(
    state: &HtmlPreviewState,
    webview_label: &str,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    // Export render windows (no capabilities) print the same sandboxed pages.
    if webview_label != "main" && !crate::export::is_render_label(webview_label) {
        return failure(StatusCode::FORBIDDEN);
    }
    if !matches!(
        request.uri().host(),
        Some("localhost" | "html-preview.localhost")
    ) {
        return failure(StatusCode::NOT_FOUND);
    }
    let head = request.method() == Method::HEAD;
    if request.method() != Method::GET && !head {
        return Response::builder()
            .status(StatusCode::METHOD_NOT_ALLOWED)
            .header(header::ALLOW, "GET, HEAD")
            .body(Vec::new())
            .expect("static response");
    }
    let parts: Vec<_> = request.uri().path().split('/').collect();
    if parts.len() < 3 || !parts[0].is_empty() || uuid::Uuid::parse_str(parts[1]).is_err() {
        return failure(StatusCode::NOT_FOUND);
    }
    let Some((root, document_name, html)) = state.snapshot(parts[1]) else {
        return failure(StatusCode::GONE);
    };
    let Some(path) = relative(&parts[2..]) else {
        return failure(StatusCode::NOT_FOUND);
    };
    let (body, length, mime) = if path == PathBuf::from(&document_name) {
        let body = if head {
            Vec::new()
        } else {
            html.as_bytes().to_vec()
        };
        (body, html.len() as u64, "text/html; charset=utf-8")
    } else {
        let Some(root) = root else {
            return failure(StatusCode::NOT_FOUND);
        };
        match read(&root, &path, head) {
            Ok((body, length)) => (body, length, mime(&path)),
            Err(status) => return failure(status),
        }
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_LENGTH, length.to_string())
        .header(header::CACHE_CONTROL, "no-store")
        .header("Content-Security-Policy", SANDBOX)
        .body(body)
        .expect("static preview response headers")
}

fn mime(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json",
        "txt" => "text/plain; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" | "apng" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "pdf" => "application/pdf",
        "xml" => "application/xml",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}
