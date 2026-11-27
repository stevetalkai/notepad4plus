use super::{
    external,
    models::PrepareRequest,
    paths::AssetFile,
    protocol, references,
    state::{MarkdownPreviewState, RegisteredImage},
};
use crate::files::{FileRecord, FileSessions};
use std::{collections::BTreeSet, path::PathBuf, sync::Arc};
use tauri::http::{Request, StatusCode};

struct Fixture {
    _temp: tempfile::TempDir,
    root: PathBuf,
    files: FileSessions,
    state: MarkdownPreviewState,
}
impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        // macOS development temp aliases are trusted fixture infrastructure,
        // not a normalization step applied to renderer/native resource paths.
        let root = temp.path().canonicalize().unwrap();
        std::fs::create_dir(root.join("docs")).unwrap();
        std::fs::write(root.join("docs/note.md"), "# note").unwrap();
        std::fs::write(root.join("image.png"), b"original-png").unwrap();
        let files = FileSessions::default();
        files.0.lock().unwrap().insert(
            "doc".into(),
            FileRecord {
                path: root.join("docs/note.md"),
                encoding: "utf-8".into(),
                bom: false,
                version: "v".into(),
                stream: None,
                saved_text: Arc::from("# note"),
                path_uncertain: false,
                path_uncertain_code: "workspacePathChanged",
            },
        );
        Self {
            _temp: temp,
            root,
            files,
            state: MarkdownPreviewState::default(),
        }
    }
    fn prepare(&self, request_id: &str, text: &str) -> super::models::AssetResponse {
        self.state
            .prepare(
                &self.files,
                &PrepareRequest {
                    document_id: Some("doc".into()),
                    request_id: request_id.into(),
                    text: text.into(),
                    locale: "en".into(),
                },
            )
            .unwrap()
    }
    fn fetch(&self, method: &str, url: &str) -> tauri::http::Response<Vec<u8>> {
        protocol::response(
            &self.state,
            &self.files,
            "main",
            Request::builder()
                .method(method)
                .uri(url)
                .body(Vec::new())
                .unwrap(),
        )
    }
}

#[test]
fn markdown_preview_reference_forms_match_fixed_main_and_exclude_examples() {
    let input = r#"![inline](a.png "title")
![explicit][ Mixed  Label ] ![Collapsed][] ![shortcut]
[mixed label]: <b space.png> "caption"
[collapsed]: c.png
[shortcut]: d.png
<IMG SRC='e.png'>
\![escaped](no-escape.png)
`![code](no-inline.png)`
<!-- <img src='no-comment.png'> -->
~~~md
![fenced](no-fence.png)
~~~
![after](f.png)
"#;
    let actual: BTreeSet<_> = references::image_references(input).into_iter().collect();
    assert_eq!(
        actual,
        ["a.png", "b space.png", "c.png", "d.png", "e.png", "f.png"]
            .map(String::from)
            .into_iter()
            .collect()
    );
    assert_eq!(
        references::image_references("![é][e\u{301}]\n[É]: x.png"),
        ["x.png"]
    );
    // The fixed Swift fence stripper retains CR rather than accepting a CRLF
    // closing fence. Do not silently claim a broader parser migration.
    assert!(
        references::image_references("```\r\n![x](no.png)\r\n```\r\n![after](also-no.png)")
            .is_empty()
    );
    let rendered: Vec<_> = super::rendered_references::image_references(
        r#"![paren](a\(1\).png) ![nested](a(2).png)
![entity](a&amp;b.png) <img src='&#x61;&amp;&copy;.png'>"#,
    )
    .into_iter()
    .map(|r| r.rendered)
    .collect();
    assert_eq!(rendered, ["a&©.png", "a(1).png", "a(2).png", "a&b.png"]);
    assert_eq!(
        super::rendered_references::image_references(r"![x](a\&amp;b.png)")[0].rendered,
        "a&amp;b.png"
    );
    assert!(super::rendered_references::image_references(r"\![fake](hidden.png)").is_empty());
}

#[test]
fn markdown_preview_parent_percent_query_fragment_and_remote_classification() {
    let f = Fixture::new();
    assert_eq!(
        references::local_path("../a%20b.svg?cache=2#view", &f.root.join("docs")),
        Some(f.root.join("a b.svg"))
    );
    assert_eq!(references::fragment("a.svg?q#view"), "#view");
    for value in [
        "https://host/image.png",
        "//host/image.png",
        "data:image/png;base64,AA==",
        "#part",
        "javascript:alert(1)",
    ] {
        assert_eq!(references::local_path(value, &f.root), None);
    }
    let url = reqwest::Url::from_file_path(f.root.join("a#b.svg")).unwrap();
    assert_eq!(
        references::local_path(url.as_str(), &f.root),
        Some(f.root.join("a#b.svg"))
    );
    #[cfg(unix)]
    {
        use std::{ffi::OsString, os::unix::ffi::OsStringExt};
        assert_eq!(
            references::local_path("../%FF.png", &f.root.join("docs")),
            Some(f.root.join(OsString::from_vec(b"\xff.png".to_vec())))
        );
    }
}

#[test]
fn markdown_preview_protocol_reads_only_registered_single_files_and_head() {
    let f = Fixture::new();
    let prepared = f.prepare(
        "r1",
        "![image](../image.png) ![again](../image.png#view) ![missing](none.png)",
    );
    assert_eq!(prepared.image_urls.len(), 2);
    assert_eq!(prepared.warnings[0].code, "markdownPreviewMissing");
    assert!(!prepared.authorization_needed);
    let url = &prepared.image_urls["../image.png"];
    let get = f.fetch("GET", url);
    assert_eq!(get.status(), StatusCode::OK);
    assert_eq!(get.body(), b"original-png");
    assert_eq!(get.headers()["content-length"], "12");
    let head = f.fetch("HEAD", url);
    assert_eq!(head.status(), StatusCode::OK);
    assert!(head.body().is_empty());
    assert_eq!(head.headers()["content-length"], "12");
    assert_eq!(
        f.fetch("POST", url).status(),
        StatusCode::METHOD_NOT_ALLOWED
    );
    assert_eq!(
        f.fetch("GET", &format!("{url}/../note.md")).status(),
        StatusCode::NOT_FOUND
    );
    let request = Request::builder().uri(url).body(Vec::new()).unwrap();
    assert_eq!(
        protocol::response(&f.state, &f.files, "script", request).status(),
        StatusCode::FORBIDDEN
    );
    let foreign = format!(
        "{}/{}/{}",
        protocol::base_url(),
        prepared.context_id,
        uuid::Uuid::new_v4()
    );
    assert_eq!(f.fetch("GET", &foreign).status(), StatusCode::NOT_FOUND);
    std::fs::write(f.root.join("a&b.png"), b"actual-html-file").unwrap();
    std::fs::write(f.root.join("a&amp;b.png"), b"wrong-raw-file").unwrap();
    std::fs::write(f.root.join("a(1).png"), b"actual-paren-file").unwrap();
    let rendered = f.prepare(
        "decoded",
        r#"<img src='../a&amp;b.png'> ![x](../a\(1\).png)"#,
    );
    assert!(rendered.warnings.is_empty());
    assert_eq!(
        f.fetch("GET", &rendered.image_urls["../a&amp;b.png"])
            .body(),
        b"actual-html-file"
    );
    assert_eq!(
        f.fetch("GET", &rendered.image_urls["../a&b.png"]).body(),
        b"actual-html-file"
    );
    assert_eq!(
        f.fetch("GET", &rendered.image_urls["../a(1).png"]).body(),
        b"actual-paren-file"
    );
}

#[test]
fn markdown_preview_new_context_survives_late_release_and_shutdown_revokes_all() {
    let f = Fixture::new();
    let old = f.prepare("old", "![image](../image.png)");
    let new = f.prepare("new", "![image](../image.png)");
    assert_ne!(old.context_id, new.context_id);
    assert_eq!(
        f.state.release(&new.context_id, "old").unwrap_err().code,
        "markdownPreviewChanged"
    );
    f.state.release(&old.context_id, "old").unwrap();
    assert_eq!(
        f.fetch("GET", &new.image_urls["../image.png"]).status(),
        StatusCode::OK
    );
    assert_eq!(
        f.fetch("GET", &old.image_urls["../image.png"]).status(),
        StatusCode::GONE
    );
    f.state.release(&old.context_id, "old").unwrap();
    f.state.shutdown();
    assert_ne!(
        f.fetch("GET", &new.image_urls["../image.png"]).status(),
        StatusCode::OK
    );
    assert!(f
        .state
        .prepare(
            &f.files,
            &PrepareRequest {
                document_id: Some("doc".into()),
                request_id: "late".into(),
                text: "".into(),
                locale: "en".into()
            }
        )
        .is_err());
}

#[test]
fn markdown_preview_file_replacement_rejected_old_url_new_prepare_recaptures() {
    let f = Fixture::new();
    let old = f.prepare("old", "![image](../image.png)");
    std::fs::rename(f.root.join("image.png"), f.root.join("old.png")).unwrap();
    std::fs::write(f.root.join("image.png"), b"new-file").unwrap();
    assert_eq!(
        f.fetch("GET", &old.image_urls["../image.png"]).status(),
        StatusCode::GONE
    );
    let new = f.prepare("new", "![image](../image.png)");
    assert_eq!(
        f.fetch("GET", &new.image_urls["../image.png"]).body(),
        b"new-file"
    );
    f.files.0.lock().unwrap().get_mut("doc").unwrap().path = f.root.join("other.md");
    assert_eq!(
        f.fetch("GET", &new.image_urls["../image.png"]).status(),
        StatusCode::GONE
    );
}

#[test]
fn markdown_preview_parent_replacement_and_same_inode_read_race_are_rejected() {
    let f = Fixture::new();
    std::fs::create_dir(f.root.join("images")).unwrap();
    std::fs::write(f.root.join("images/a.png"), b"old").unwrap();
    let prepared = f.prepare("r", "![image](../images/a.png)");
    std::fs::rename(f.root.join("images"), f.root.join("old-images")).unwrap();
    std::fs::create_dir(f.root.join("images")).unwrap();
    std::fs::write(f.root.join("images/a.png"), b"new").unwrap();
    assert_eq!(
        f.fetch("GET", &prepared.image_urls["../images/a.png"])
            .status(),
        StatusCode::GONE
    );
    let mut file = AssetFile::open(&f.root.join("image.png")).unwrap();
    let result = file.read(|| {
        std::fs::write(f.root.join("image.png"), b"changed-data").unwrap();
    });
    assert_eq!(result.err().unwrap().code, "markdownPreviewChanged");
    // Stable same-inode edits between requests are valid; no size cap was added.
    assert_eq!(file.read(|| {}).unwrap(), b"changed-data");
}

#[test]
fn markdown_preview_only_denied_images_offer_authorization_and_repeat_is_suppressed() {
    let f = Fixture::new();
    let prepared = f.prepare("r", "![image](../image.png) ![missing](missing.png)");
    let context = f.state.context(&prepared.context_id, Some("r")).unwrap();
    assert!(context.permission_candidate().unwrap().is_none());
    // Inject the platform's PermissionDenied outcome; actual OS permissions
    // cannot be reliably forced in a root-runner. The grant opens a real file.
    context.set_test_error("../image.png", "markdownPreviewPermissionDenied");
    assert!(context.response(false).unwrap().authorization_needed);
    let candidate = context.permission_candidate().unwrap().unwrap();
    assert_eq!(candidate.0, f.root);
    assert_eq!(candidate.2, "../image.png");
    assert!(context.permission_candidate().unwrap().is_none());
    assert!(context.response(true).unwrap().cancelled);
    assert!(!context.response(true).unwrap().authorization_needed);
    assert!(context
        .grant(&f.files, &f.root.join("docs"), &candidate.1)
        .is_err());
    context.grant(&f.files, &f.root, &candidate.1).unwrap();
    assert_eq!(context.response(false).unwrap().image_urls.len(), 1);
    assert_eq!(
        super::paths::io_error(std::io::Error::from(std::io::ErrorKind::NotFound)).code,
        "markdownPreviewMissing"
    );
}

#[cfg(unix)]
#[test]
fn markdown_preview_links_do_not_register_or_become_permission_candidates() {
    let f = Fixture::new();
    std::os::unix::fs::symlink(f.root.join("image.png"), f.root.join("link.png")).unwrap();
    let prepared = f.prepare("r", "![image](../link.png)");
    assert!(prepared.image_urls.is_empty());
    assert_eq!(prepared.warnings[0].code, "markdownPreviewLink");
    assert!(!prepared.authorization_needed);
    let context = f.state.context(&prepared.context_id, Some("r")).unwrap();
    assert!(context.permission_candidate().unwrap().is_none());
}

#[test]
fn markdown_preview_external_link_whitelist_does_not_accept_local_or_script_urls() {
    for value in [
        "https://example.com/a?q=2",
        "http://example.com",
        "mailto:user@example.com",
    ] {
        assert!(external::validate(value).is_ok());
    }
    for value in [
        "file:///etc/passwd",
        "javascript:alert(1)",
        "data:text/html,hi",
        "ftp://example.com/a",
        "mailto:",
        "https://example.com\n",
    ] {
        assert_eq!(
            external::validate(value).unwrap_err().code,
            "markdownExternalURLInvalid"
        );
    }
}

#[test]
fn image_sources_register_public_and_local_images_and_drafts_only_public() {
    let fixture = Fixture::new();
    let text = "![local](../image.png) ![remote](https://example.com/a.png) [微笑R]\n\
                ![data](data:image/png;base64,iVBORw0KGgo=)";
    let response = fixture.prepare("render", text);
    let local: Vec<_> = response
        .image_sources
        .iter()
        .filter(|source| source.is_local)
        .collect();
    let public: BTreeSet<_> = response
        .image_sources
        .iter()
        .filter(|source| !source.is_local)
        .map(|source| source.url.clone())
        .collect();
    assert_eq!(local.len(), 1);
    assert_eq!(
        public,
        BTreeSet::from([
            "https://example.com/a.png".to_string(),
            "data:image/png;base64,iVBORw0KGgo=".to_string(),
        ])
    );

    let context = fixture
        .state
        .context(&response.context_id, Some("render"))
        .unwrap();
    let Ok(RegisteredImage::Local(file)) = context.image_source(&local[0].reference) else {
        panic!("registered local image");
    };
    assert!(file.lock().unwrap().registered_metadata().is_ok());
    // Canvas pixels from the first read must not be copied as the edited file.
    std::fs::write(fixture.root.join("image.png"), b"edited-content").unwrap();
    assert_eq!(
        file.lock()
            .unwrap()
            .registered_metadata()
            .err()
            .unwrap()
            .code,
        "markdownPreviewChanged"
    );
    assert_eq!(
        context.image_source("unregistered").err().unwrap().code,
        "markdownPreviewMissing"
    );

    let draft = fixture
        .state
        .prepare(
            &fixture.files,
            &PrepareRequest {
                document_id: None,
                request_id: "draft".into(),
                text: text.into(),
                locale: "en".into(),
            },
        )
        .unwrap();
    assert!(draft.image_sources.iter().all(|source| !source.is_local));
    assert_eq!(draft.image_sources.len(), public.len());
    assert!(
        draft.image_urls.is_empty() && draft.warnings.is_empty() && !draft.authorization_needed
    );
}
