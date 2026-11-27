// Fixed main image preview: a view-only image document shows its actual file.
// The URL names an open document id only; the file path never leaves Rust.
use super::{preview_only, storage::bounded_read, FileSessions};
use tauri::{
    http::{header, Method, Request, Response, StatusCode},
    AppHandle, Manager,
};

pub fn protocol_response(
    app: &AppHandle,
    webview_label: &str,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    response(&app.state::<FileSessions>(), webview_label, request)
}

fn failure(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CACHE_CONTROL, "no-store")
        .body(Vec::new())
        .expect("static error response")
}

pub(crate) fn response(
    files: &FileSessions,
    webview_label: &str,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    if webview_label != "main" || request.method() != Method::GET {
        return failure(StatusCode::FORBIDDEN);
    }
    if !matches!(
        request.uri().host(),
        Some("localhost" | "document-image.localhost")
    ) {
        return failure(StatusCode::NOT_FOUND);
    }
    let id = request.uri().path().trim_start_matches('/');
    let Some(path) = files
        .0
        .lock()
        .ok()
        .and_then(|records| records.get(id).map(|record| record.path.clone()))
    else {
        return failure(StatusCode::GONE);
    };
    if !preview_only::is_preview_only(&path) {
        return failure(StatusCode::FORBIDDEN);
    }
    let Ok(bytes) = bounded_read(&path) else {
        return failure(StatusCode::NOT_FOUND);
    };
    let mime = match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        _ => "image/webp",
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "sandbox; default-src 'none'")
        .body(bytes)
        .expect("static image response headers")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files::FileRecord;
    use std::sync::Arc;

    #[test]
    fn only_open_view_only_images_are_served_to_the_main_window() {
        let root = tempfile::tempdir().unwrap();
        let (image, text) = (root.path().join("a.png"), root.path().join("a.txt"));
        std::fs::write(&image, [137, 80, 78, 71]).unwrap();
        std::fs::write(&text, "secret").unwrap();
        let files = FileSessions::default();
        for (id, path) in [("img", &image), ("txt", &text)] {
            files.0.lock().unwrap().insert(
                id.into(),
                FileRecord {
                    path: path.clone(),
                    encoding: "utf-8".into(),
                    bom: false,
                    version: "v".into(),
                    stream: None,
                    saved_text: Arc::from(""),
                    path_uncertain: false,
                    path_uncertain_code: "workspacePathChanged",
                },
            );
        }
        let get = |url: &str, label: &str| {
            response(
                &files,
                label,
                Request::builder().uri(url).body(Vec::new()).unwrap(),
            )
        };
        let ok = get("document-image://localhost/img?v=1", "main");
        assert_eq!(
            (ok.status(), ok.body().as_slice()),
            (StatusCode::OK, [137, 80, 78, 71].as_slice())
        );
        assert_eq!(ok.headers()["content-type"], "image/png");
        assert_eq!(
            get("document-image://localhost/txt", "main").status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            get("document-image://localhost/img", "script").status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            get("document-image://localhost/missing", "main").status(),
            StatusCode::GONE
        );
    }
}
