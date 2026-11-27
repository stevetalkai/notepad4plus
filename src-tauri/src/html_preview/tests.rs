use super::{protocol::response, HtmlPreviewState};
use tauri::http::{Request, StatusCode};

fn get(
    state: &HtmlPreviewState,
    method: &str,
    url: &str,
    label: &str,
) -> tauri::http::Response<Vec<u8>> {
    let request = Request::builder()
        .method(method)
        .uri(url)
        .body(Vec::new())
        .unwrap();
    response(state, label, request)
}

#[test]
fn preview_serves_current_text_and_only_files_inside_the_folder() {
    let root = tempfile::tempdir().unwrap();
    let folder = root.path().join("site");
    std::fs::create_dir_all(folder.join("img")).unwrap();
    std::fs::write(folder.join("page one.html"), "<p>saved</p>").unwrap();
    std::fs::write(folder.join("style.css"), "p{}").unwrap();
    std::fs::write(folder.join("img/a.png"), [1, 2, 3]).unwrap();
    std::fs::write(root.path().join("secret.txt"), "secret").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(root.path().join("secret.txt"), folder.join("link.txt")).unwrap();

    let state = HtmlPreviewState::default();
    let (id, url) = state.open(Some(folder.join("page one.html"))).unwrap();
    assert!(url.ends_with(&format!("{id}/page%20one.html")), "{url}");
    let base = url.rsplit_once('/').unwrap().0.to_string();
    assert_eq!(state.update(&id, "<p>edited</p>".into()).unwrap(), 1);

    let page = get(&state, "GET", &format!("{url}?v=1"), "main");
    assert_eq!(page.status(), StatusCode::OK);
    assert_eq!(page.body(), b"<p>edited</p>");
    assert!(page.headers()["content-security-policy"]
        .to_str()
        .unwrap()
        .starts_with("sandbox allow-scripts"));
    assert!(!page.headers()["content-security-policy"]
        .to_str()
        .unwrap()
        .contains("same-origin"));
    let css = get(&state, "GET", &format!("{base}/style.css"), "main");
    assert_eq!(
        (css.status(), css.body().as_slice()),
        (StatusCode::OK, b"p{}".as_slice())
    );
    assert_eq!(css.headers()["content-type"], "text/css; charset=utf-8");
    let head = get(&state, "HEAD", &format!("{base}/img/a.png"), "main");
    assert_eq!((head.status(), head.body().len()), (StatusCode::OK, 0));
    assert_eq!(head.headers()["content-length"], "3");
    for path in [
        "../secret.txt",
        "%2E%2E/secret.txt",
        "img/../../secret.txt",
        "missing.css",
        "img",
    ] {
        assert_eq!(
            get(&state, "GET", &format!("{base}/{path}"), "main").status(),
            StatusCode::NOT_FOUND,
            "{path}"
        );
    }
    #[cfg(unix)]
    assert_eq!(
        get(&state, "GET", &format!("{base}/link.txt"), "main").status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        get(&state, "GET", &url, "script").status(),
        StatusCode::FORBIDDEN
    );
    // Hidden export render windows read the same page; other labels never do.
    assert_eq!(
        get(&state, "GET", &url, "export-render-0123").status(),
        StatusCode::OK
    );
    assert_eq!(
        get(&state, "GET", &url, "export-renderer").status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        get(&state, "POST", &url, "main").status(),
        StatusCode::METHOD_NOT_ALLOWED
    );
    state.close(&id);
    assert_eq!(get(&state, "GET", &url, "main").status(), StatusCode::GONE);
}

#[test]
fn a_draft_preview_has_no_folder_resources() {
    let state = HtmlPreviewState::default();
    let (id, url) = state.open(None).unwrap();
    assert!(url.ends_with("/index.html"));
    state.update(&id, "<h1>draft</h1>".into()).unwrap();
    assert_eq!(get(&state, "GET", &url, "main").body(), b"<h1>draft</h1>");
    let base = url.rsplit_once('/').unwrap().0;
    assert_eq!(
        get(&state, "GET", &format!("{base}/style.css"), "main").status(),
        StatusCode::NOT_FOUND
    );
}
