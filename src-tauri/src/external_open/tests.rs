use super::{arguments, open_document, queue::Kind, read, ExternalOpenFiles};
use crate::{
    files::{self, FileSessions},
    scripts::packages,
};
use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
};

fn root(folder: &tempfile::TempDir) -> PathBuf {
    folder.path().canonicalize().unwrap()
}
fn enqueue(queue: &ExternalOpenFiles, cwd: &Path, args: &[&str]) {
    queue
        .enqueue(args.iter().map(|arg| OsString::from(*arg)), cwd)
        .unwrap();
}
fn recent(folder: &Path) -> files::recent::RecentFiles {
    files::recent::RecentFiles(std::sync::Mutex::new(files::recent::RecentStore::load(
        folder.join("recent.json"),
    )))
}

#[test]
fn pending_queue_prioritizes_documents_keeps_tokens_until_finished_and_can_reaccept() {
    let folder = tempfile::tempdir().unwrap();
    let cwd = root(&folder);
    let queue = ExternalOpenFiles::default();
    enqueue(
        &queue,
        &cwd,
        &[
            "one.nppscript",
            "one.txt",
            "two.NPPSCRIPT",
            "two.txt",
            "./one.txt",
        ],
    );
    let first = queue.list().unwrap();
    assert_eq!(
        first
            .iter()
            .map(|entry| entry.file_name.as_str())
            .collect::<Vec<_>>(),
        ["one.txt", "two.txt", "one.nppscript", "two.NPPSCRIPT"]
    );
    assert_eq!(first[0].kind, Kind::Document);
    assert_eq!(first[2].kind, Kind::ScriptPackage);
    assert!(first
        .iter()
        .all(|entry| uuid::Uuid::parse_str(&entry.id).is_ok()));
    enqueue(&queue, &cwd, &["one.nppscript", "./one.txt"]);
    assert_eq!(queue.list().unwrap().len(), 4);
    assert_eq!(queue.list().unwrap()[0].id, first[0].id);
    queue.finish(&first[2].id).unwrap();
    enqueue(&queue, &cwd, &["one.nppscript"]);
    let next = queue.list().unwrap();
    assert_eq!(next.len(), 4);
    assert_ne!(next[3].id, first[2].id);
    assert_eq!(
        queue
            .path(&first[2].id, Kind::ScriptPackage)
            .unwrap_err()
            .code,
        "externalOpenMissing"
    );
    let view = serde_json::to_value(&next[0]).unwrap();
    let mut keys = view
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect::<Vec<_>>();
    keys.sort();
    assert_eq!(keys, ["fileName", "id", "kind"]);
    assert!(!view.to_string().contains(cwd.to_str().unwrap()));
}

#[test]
fn arguments_resolve_callback_cwd_file_urls_and_retain_rejected_options_for_reporting() {
    let folder = tempfile::tempdir().unwrap();
    let cwd = root(&folder);
    let queue = ExternalOpenFiles::default();
    let path = cwd.join("中文 # sample.nppscript");
    let url = tauri::Url::from_file_path(&path).unwrap();
    queue
        .enqueue(
            [
                url.as_str().into(),
                "--unrecognized".into(),
                "https://example.invalid/file.nppscript".into(),
                "file:///bad%00path".into(),
                "--".into(),
                "-literal.txt".into(),
            ],
            &cwd,
        )
        .unwrap();
    let entries = queue.list().unwrap();
    assert_eq!(entries.len(), 5);
    assert_eq!(entries.last().unwrap().kind, Kind::ScriptPackage);
    assert_eq!(
        queue.path(&entries[4].id, Kind::ScriptPackage).unwrap(),
        path
    );
    for item in &entries[..3] {
        assert_eq!(
            queue.path(&item.id, Kind::Document).unwrap_err().code,
            "externalOpenArgument"
        );
    }
    assert_eq!(
        queue.path(&entries[3].id, Kind::Document).unwrap(),
        cwd.join("-literal.txt")
    );
    assert_eq!(
        arguments::file_argument("folder/../file.txt".as_ref(), &cwd, false).unwrap(),
        cwd.join("file.txt")
    );
    assert_eq!(
        arguments::file_argument("file.txt".as_ref(), Path::new(""), false)
            .unwrap_err()
            .code,
        "externalOpenArgument"
    );
}

#[test]
fn unknown_token_and_wrong_kind_cannot_read_a_native_path_or_consume_another_item() {
    let folder = tempfile::tempdir().unwrap();
    let cwd = root(&folder);
    let queue = ExternalOpenFiles::default();
    enqueue(&queue, &cwd, &["source.txt"]);
    assert_eq!(
        queue.path("guessed", Kind::Document).unwrap_err().code,
        "externalOpenMissing"
    );
    assert_eq!(
        queue.finish("guessed").unwrap_err().code,
        "externalOpenMissing"
    );
    let entry = queue.list().unwrap().remove(0);
    assert_eq!(
        queue.path(&entry.id, Kind::ScriptPackage).unwrap_err().code,
        "externalOpenArgument"
    );
    assert_eq!(queue.list().unwrap().len(), 1);
}

#[test]
fn external_document_reuses_codec_existing_id_and_keeps_registered_record() {
    let folder = tempfile::tempdir().unwrap();
    let cwd = root(&folder);
    let path = cwd.join("source.txt");
    fs::write(&path, [0xff, 0xfe, b'A', 0, b'\n', 0]).unwrap();
    let queue = ExternalOpenFiles::default();
    enqueue(&queue, &cwd, &["source.txt"]);
    let id = queue.list().unwrap()[0].id.clone();
    let files = FileSessions::default();
    let recent = recent(&cwd);
    let first = open_document(&queue, &files, &recent, &id).unwrap();
    assert_eq!(first.text, "A\n");
    assert!(first.bom);
    assert_eq!(first.encoding, "utf-16le");
    assert_eq!(queue.list().unwrap().len(), 1); // Reading is not confirmation.
    fs::write(&path, "new disk text").unwrap();
    let second = open_document(&queue, &files, &recent, &id).unwrap();
    assert_eq!(second.id, first.id);
    assert_eq!(second.version, first.version);
    let records = files.0.lock().unwrap();
    assert_eq!(records.len(), 1);
    assert_eq!(records[&first.id].saved_text.as_ref(), "A\n");
    drop(records);
    assert_eq!(recent.0.lock().unwrap().list().documents.len(), 1);
}

#[test]
fn external_document_rejects_sparse_oversize_and_directories_without_registration() {
    let folder = tempfile::tempdir().unwrap();
    let cwd = root(&folder);
    let path = cwd.join("large.txt");
    fs::File::create(&path)
        .unwrap()
        .set_len(files::MAX_FILE_BYTES + 1)
        .unwrap();
    assert_eq!(read::read_bytes(&path).unwrap_err().code, "tooLarge");
    assert_eq!(read::read_bytes(&cwd).unwrap_err().code, "notFile");
}

#[test]
fn external_document_refuses_same_inode_content_changes_and_file_identity_replacement() {
    let folder = tempfile::tempdir().unwrap();
    let cwd = root(&folder);
    let path = cwd.join("source.txt");
    fs::write(&path, "old").unwrap();
    let error = read::read_before_open(&path, || {
        fs::write(&path, "different length").unwrap();
    })
    .unwrap_err();
    assert_eq!(error.code, "externalOpenChanged");
    let error = read::read_before_open(&path, || {
        fs::rename(&path, cwd.join("previous.txt")).unwrap();
        fs::write(&path, "new").unwrap();
    })
    .unwrap_err();
    assert_eq!(error.code, "externalOpenChanged");
}

#[test]
fn external_document_refuses_parent_replacement_after_capturing_its_handle() {
    let folder = tempfile::tempdir().unwrap();
    let cwd = root(&folder);
    let parent = cwd.join("selected");
    fs::create_dir(&parent).unwrap();
    let path = parent.join("source.txt");
    fs::write(&path, "old").unwrap();
    let error = read::read_before_open(&path, || {
        fs::rename(&parent, cwd.join("previous")).unwrap();
        fs::create_dir(&parent).unwrap();
        fs::write(&path, "new").unwrap();
    })
    .unwrap_err();
    assert_eq!(error.code, "externalOpenChanged");
}

#[cfg(unix)]
#[test]
fn external_document_rejects_selected_links_ancestor_links_and_fifo_swaps() {
    use std::os::unix::fs::symlink;
    let folder = tempfile::tempdir().unwrap();
    let cwd = root(&folder);
    let path = cwd.join("source.txt");
    fs::write(&path, "old").unwrap();
    let link = cwd.join("linked.txt");
    symlink(&path, &link).unwrap();
    assert_eq!(
        read::read_bytes(&link).unwrap_err().code,
        "externalOpenLink"
    );
    let parent = cwd.join("alias");
    symlink(&cwd, &parent).unwrap();
    assert_eq!(
        read::read_bytes(&parent.join("source.txt"))
            .unwrap_err()
            .code,
        "externalOpenLink"
    );
    let error = read::read_before_open(&path, || {
        use std::os::unix::ffi::OsStrExt;
        fs::rename(&path, cwd.join("previous.txt")).unwrap();
        let raw = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(raw.as_ptr(), 0o600) }, 0);
    })
    .unwrap_err();
    assert_eq!(error.code, "notFile");
}

#[cfg(target_os = "linux")]
#[test]
fn native_non_utf8_paths_and_percent_encoded_file_urls_do_not_collapse_lossy_names() {
    use std::os::unix::ffi::OsStringExt;
    let folder = tempfile::tempdir().unwrap();
    let cwd = root(&folder);
    let first = OsString::from_vec(b"same-\xff.txt".to_vec());
    let second = OsString::from_vec(b"same-\xfe.txt".to_vec());
    fs::write(cwd.join(&first), "first").unwrap();
    fs::write(cwd.join(&second), "second").unwrap();
    let queue = ExternalOpenFiles::default();
    queue.enqueue([first, second], &cwd).unwrap();
    let items = queue.list().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0].file_name, items[1].file_name);
    let paths: Vec<_> = items
        .iter()
        .map(|entry| queue.path(&entry.id, Kind::Document).unwrap())
        .collect();
    assert_ne!(paths[0], paths[1]);
    assert_eq!(read::read_bytes(&paths[0]).unwrap().1, b"first");
    let url = tauri::Url::from_file_path(&paths[0]).unwrap();
    assert_eq!(
        arguments::file_argument(url.as_str().as_ref(), &cwd, false).unwrap(),
        paths[0]
    );
}

#[test]
fn external_package_uses_picker_format_validation_and_leaves_library_unchanged() {
    let folder = tempfile::tempdir().unwrap();
    let cwd = root(&folder);
    let path = cwd.join("sample.nppscript");
    let package = serde_json::json!({"schemaVersion":1,"kind":"script","exportedAt":"2026-10-04T00:00:00Z",
        "script":{"name":"External","summary":"Generated fixture","source":"function run(ctx) { return ctx.text; }","categoryRawValue":"general"}});
    fs::write(&path, serde_json::to_vec(&package).unwrap()).unwrap();
    let candidate = packages::read_external(&path).unwrap();
    assert_eq!(candidate.file_name, "sample.nppscript");
    assert_eq!(candidate.name, "External");
    assert_eq!(candidate.source, "function run(ctx) { return ctx.text; }");
    assert!(!cwd.join("script-plugins.json").exists());
    fs::write(&path, br#"{"kind":"pipeline"}"#).unwrap();
    assert_eq!(
        packages::read_external(&path).unwrap_err().code,
        "scriptPackageUnsupported"
    );
    let pipeline = cwd.join("unsupported.NPPPIPELINE");
    fs::write(&pipeline, serde_json::to_vec(&package).unwrap()).unwrap();
    assert_eq!(
        packages::read_external(&pipeline).unwrap_err().code,
        "scriptPackageUnsupported"
    );
    let queue = ExternalOpenFiles::default();
    enqueue(&queue, &cwd, &["unsupported.NPPPIPELINE"]);
    assert_eq!(queue.list().unwrap()[0].kind, Kind::ScriptPackage);
}

#[cfg(windows)]
#[test]
fn callback_rejects_drive_relative_windows_paths_but_accepts_absolute_drive_paths() {
    assert_eq!(
        arguments::file_argument("C:file.txt".as_ref(), Path::new("C:\\caller"), false)
            .unwrap_err()
            .code,
        "externalOpenArgument"
    );
    assert_eq!(
        arguments::file_argument(
            "C:\\caller\\file.txt".as_ref(),
            Path::new("C:\\other"),
            false
        )
        .unwrap(),
        PathBuf::from("C:\\caller\\file.txt")
    );
}

#[test]
fn a_lone_folder_becomes_the_workspace_and_folders_among_items_are_skipped() {
    let folder = tempfile::tempdir().unwrap();
    let cwd = root(&folder);
    fs::create_dir(cwd.join("project")).unwrap();
    fs::create_dir(cwd.join("other")).unwrap();
    let queue = ExternalOpenFiles::default();
    enqueue(&queue, &cwd, &["--", "project"]);
    let lone = queue.list().unwrap();
    assert_eq!(lone[0].kind, Kind::Directory);
    assert_eq!(
        queue.path(&lone[0].id, Kind::Directory).unwrap(),
        cwd.join("project")
    );
    assert!(queue.path(&lone[0].id, Kind::Document).is_err());
    queue.finish(&lone[0].id).unwrap();
    enqueue(&queue, &cwd, &["project", "notes.txt", "other"]);
    let mixed = queue.list().unwrap();
    assert_eq!(
        mixed
            .iter()
            .map(|entry| (entry.file_name.as_str(), entry.kind))
            .collect::<Vec<_>>(),
        [
            ("notes.txt", Kind::Document),
            ("project", Kind::SkippedDirectory),
            ("other", Kind::SkippedDirectory)
        ]
    );
    assert!(queue.path(&mixed[1].id, Kind::Directory).is_err());
}
