use super::{
    annotation_tests::Fixture,
    index_catalog::Catalog,
    index_changes::{structural, ChangeBatch},
    index_controller::IndexController,
    index_models::{FindRequest, IndexSnapshot, INDEX_LIMIT},
    index_scan::{self, IndexRoot},
    index_worker::Worker,
};
use notify::{
    event::{CreateKind, DataChange, Flag, MetadataKind, ModifyKind, RenameMode},
    Event, EventKind,
};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

pub(super) fn request(fixture: &Fixture, query: &str) -> FindRequest {
    FindRequest {
        workspace_id: fixture.root.id.clone(),
        query: query.into(),
        offset: 0,
        revision: None,
    }
}

pub(super) fn root(fixture: &Fixture) -> IndexRoot {
    let state = fixture.state.lock().unwrap();
    let workspace = state.workspace.as_ref().unwrap();
    IndexRoot {
        id: workspace.info.id.clone(),
        path: workspace.path.clone(),
        directory: workspace.root.clone(),
        identity: workspace.identity,
    }
}

pub(super) type Published = Arc<Mutex<Vec<IndexSnapshot>>>;

pub(super) fn attach(fixture: &Fixture, limit: usize) -> (Arc<IndexController>, Worker, Published) {
    let controller = IndexController::manual(root(fixture), limit);
    let published = Arc::new(Mutex::new(Vec::new()));
    let output = published.clone();
    let worker = Worker::new(
        &controller,
        Arc::new(move |event| output.lock().unwrap().push(event)),
    );
    worker.full_scan(false);
    fixture
        .state
        .lock()
        .unwrap()
        .workspace
        .as_mut()
        .unwrap()
        .index = Some(controller.clone());
    (controller, worker, published)
}

pub(super) fn change(fixture: &Fixture, kind: EventKind, paths: &[&str]) -> ChangeBatch {
    let mut batch = ChangeBatch::default();
    let mut event = Event::new(kind);
    for path in paths {
        event = event.add_path(fixture.root_path.join(path));
    }
    batch.add(&fixture.root_path, event);
    batch
}

fn query(catalog: &Catalog, text: &str) -> super::index_models::FindResult {
    catalog
        .find(&FindRequest {
            workspace_id: "root".into(),
            query: text.into(),
            offset: 0,
            revision: None,
        })
        .unwrap()
}

#[test]
fn unicode_casefold_matches_main_without_removing_accents() {
    let mut catalog = Catalog::new(Path::new("/selected-root"), INDEX_LIMIT);
    catalog.rebuild(
        [
            "Straße.txt",
            "café.txt",
            "cafe\u{301}.txt",
            "ΟΣ.txt",
            "İstanbul.txt",
        ]
        .map(PathBuf::from)
        .to_vec(),
    );
    assert_eq!(query(&catalog, "STRASSE").total, 1);
    assert_eq!(query(&catalog, "CAFÉ").total, 2);
    assert_eq!(query(&catalog, "cafe").total, 0);
    assert_eq!(query(&catalog, "ος").total, 1);
    assert_eq!(query(&catalog, "istanbul").total, 0);
    assert_eq!(query(&catalog, " SELECTED-ROOT ").total, 5);
}

#[test]
fn catalog_rejects_half_expanded_filename_matches_without_changing_index_ids_or_pages() {
    let mut catalog = Catalog::new(Path::new("/root"), INDEX_LIMIT);
    catalog.rebuild(["Straße.txt", "ﬃ.txt", "İ.txt"].map(PathBuf::from).to_vec());
    let before = query(&catalog, "");
    assert_eq!(query(&catalog, "stras").total, 0);
    assert_eq!(query(&catalog, "/f").total, 0);
    assert_eq!(query(&catalog, "/i").total, 0);
    assert_eq!(query(&catalog, "STRASSE").total, 1);
    assert_eq!(query(&catalog, "/ffi").total, 1);
    assert_eq!(query(&catalog, "/i\u{307}").total, 1);
    let after = query(&catalog, "");
    assert_eq!(before.revision, after.revision);
    assert_eq!(
        before
            .entries
            .iter()
            .map(|entry| &entry.id)
            .collect::<Vec<_>>(),
        after
            .entries
            .iter()
            .map(|entry| &entry.id)
            .collect::<Vec<_>>()
    );
}

#[test]
fn lookup_pages_entire_index_and_requires_current_revision_after_first_page() {
    let mut catalog = Catalog::new(Path::new("/root"), INDEX_LIMIT);
    catalog.rebuild(
        (0..401)
            .map(|index| PathBuf::from(format!("folder/file{index:04}.txt")))
            .collect(),
    );
    let first = query(&catalog, "");
    assert_eq!(first.entries.len(), 200);
    assert_eq!(first.total, 401);
    assert!(first.has_more);
    let mut request = FindRequest {
        workspace_id: "root".into(),
        query: "".into(),
        offset: 200,
        revision: None,
    };
    assert_eq!(
        catalog.find(&request).unwrap_err().code,
        "workspaceIndexChanged"
    );
    request.revision = Some(first.revision);
    assert_eq!(catalog.find(&request).unwrap().entries.len(), 200);
    request.offset = 400;
    assert_eq!(catalog.find(&request).unwrap().entries.len(), 1);
    catalog.apply(vec![("new.txt".into(), vec!["new.txt".into()])]);
    assert_eq!(
        catalog.find(&request).unwrap_err().code,
        "workspaceIndexChanged"
    );
}

#[test]
fn production_cap_and_extensions_are_independent_of_tree_page_size() {
    let mut catalog = Catalog::new(Path::new("/root"), INDEX_LIMIT);
    let mut paths: Vec<_> = (0..INDEX_LIMIT + 1)
        .map(|index| PathBuf::from(format!("file{index}.TXT")))
        .collect();
    paths[0] = "README".into();
    paths[1] = "other.Rs".into();
    catalog.rebuild(paths);
    assert_eq!(catalog.len(), 50_000);
    assert!(catalog.truncated);
    assert_eq!(catalog.extensions(), vec!["rs", "txt"]);
    assert_eq!(query(&catalog, "").entries.len(), 200);
}

#[test]
fn incremental_replace_preserves_same_path_ids_and_revision_and_frees_capacity_before_insert() {
    let mut catalog = Catalog::new(Path::new("/root"), 2);
    catalog.rebuild(vec!["a.txt".into(), "b.txt".into()]);
    let before = query(&catalog, "a.txt");
    assert!(!catalog.apply(vec![("a.txt".into(), vec!["a.txt".into()])]));
    let same = query(&catalog, "a.txt");
    assert_eq!(same.entries[0].id, before.entries[0].id);
    assert_eq!(same.revision, before.revision);
    catalog.apply(vec![
        ("new.txt".into(), vec!["new.txt".into()]),
        ("a.txt".into(), vec![]),
    ]);
    assert_eq!(query(&catalog, "new.txt").total, 1);
    assert_eq!(catalog.len(), 2);
    assert!(!catalog.truncated);
    assert_eq!(
        catalog.path(&before.entries[0].id).unwrap_err().code,
        "workspaceFileMissing"
    );
}

#[test]
fn truncation_only_clears_after_full_bounded_scan() {
    let mut catalog = Catalog::new(Path::new("/root"), 2);
    catalog.rebuild(vec!["a".into(), "b".into(), "c".into()]);
    catalog.apply(vec![("a".into(), vec![])]);
    assert!(catalog.truncated);
    catalog.rebuild(vec!["b".into(), "c".into()]);
    assert!(!catalog.truncated);
}

#[test]
fn content_and_metadata_notifications_do_not_request_tree_refresh() {
    for kind in [
        ModifyKind::Any,
        ModifyKind::Data(DataChange::Any),
        ModifyKind::Metadata(MetadataKind::Any),
    ] {
        let event = Event::new(EventKind::Modify(kind)).add_path("/root/file.txt".into());
        assert!(!structural(&event));
        let mut batch = ChangeBatch::default();
        batch.add(Path::new("/root"), event);
        assert!(batch.is_empty());
    }
}

#[test]
fn rename_batch_collapses_subtrees_and_filters_outside_and_hidden_paths() {
    let mut batch = ChangeBatch::default();
    batch.add(
        Path::new("/root"),
        Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::Both)))
            .add_path("/root/old".into())
            .add_path("/root/new".into()),
    );
    for path in [
        "/root/new/deep/file",
        "/root/.hidden",
        "/root/node_modules/a",
        "/root-other/file",
    ] {
        batch.add(
            Path::new("/root"),
            Event::new(EventKind::Create(CreateKind::Any)).add_path(path.into()),
        );
    }
    assert_eq!(
        batch.collapsed(),
        vec![PathBuf::from("new"), PathBuf::from("old")]
    );
}

#[test]
fn system_rescan_is_bounded_to_selected_root_even_for_outside_event_path() {
    let mut batch = ChangeBatch::default();
    let mut event = Event::new(EventKind::Other).add_path("/not-authorized".into());
    event.attrs.set_flag(Flag::Rescan);
    batch.add(Path::new("/root"), event);
    assert!(batch.full_scan);
}

#[test]
fn bounded_scan_reads_unexpanded_directories_and_skips_hidden_excluded_and_special_entries() {
    let fixture = Fixture::new();
    for directory in ["deep/a/b", "node_modules", ".hidden"] {
        fs::create_dir_all(fixture.root_path.join(directory)).unwrap();
        fs::write(fixture.root_path.join(directory).join("child.txt"), "").unwrap();
    }
    fs::write(fixture.root_path.join(".env"), "").unwrap();
    fs::write(fixture.root_path.join("build"), "").unwrap();
    fs::write(fixture.root_path.join("bytes.bin"), [0, 255]).unwrap();
    let result =
        index_scan::scan(&root(&fixture), &index_scan::root_node(), 50_001, || false).unwrap();
    assert_eq!(
        result.files,
        [
            ".env",
            "build",
            "bytes.bin",
            "deep/a/b/child.txt",
            "file.txt"
        ]
        .map(PathBuf::from)
    );
    assert!(result.warning.is_none());
    assert_eq!(
        index_scan::scan(&root(&fixture), &index_scan::root_node(), 3, || false)
            .unwrap()
            .files
            .len(),
        3
    );
}

#[test]
fn scan_cancellation_and_root_replacement_reject_old_result() {
    let fixture = Fixture::new();
    let captured = root(&fixture);
    assert_eq!(
        index_scan::scan(&captured, &index_scan::root_node(), 50_001, || true)
            .err()
            .unwrap()
            .code,
        "workspaceChanged"
    );
    fs::rename(&fixture.root_path, fixture.base.join("moved-root")).unwrap();
    fs::create_dir(&fixture.root_path).unwrap();
    assert_eq!(
        index_scan::scan(&captured, &index_scan::root_node(), 50_001, || false)
            .err()
            .unwrap()
            .code,
        "workspaceChanged"
    );
}

#[cfg(unix)]
#[test]
fn scan_never_follows_file_or_directory_links_or_opens_fifo() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new();
    let outside = fixture.base.join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("private.txt"), "outside").unwrap();
    symlink(&outside, fixture.root_path.join("link-dir")).unwrap();
    symlink(
        outside.join("private.txt"),
        fixture.root_path.join("link.txt"),
    )
    .unwrap();
    let fifo = std::ffi::CString::new(fixture.root_path.join("fifo").to_str().unwrap()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
    let result =
        index_scan::scan(&root(&fixture), &index_scan::root_node(), 50_001, || false).unwrap();
    assert_eq!(result.files, vec![PathBuf::from("file.txt")]);
}

#[cfg(unix)]
#[test]
fn native_non_utf8_paths_keep_distinct_opaque_ids_despite_same_display_path() {
    use std::{ffi::OsString, os::unix::ffi::OsStringExt};
    let a = PathBuf::from(OsString::from_vec(b"file\xff.txt".to_vec()));
    let b = PathBuf::from(OsString::from_vec(b"file\xfe.txt".to_vec()));
    let mut catalog = Catalog::new(Path::new("/root"), 10);
    catalog.rebuild(vec![a.clone(), b.clone()]);
    let found = query(&catalog, "file");
    assert_eq!(found.entries[0].path, found.entries[1].path);
    assert_ne!(found.entries[0].id, found.entries[1].id);
    assert_ne!(
        catalog.path(&found.entries[0].id).unwrap(),
        catalog.path(&found.entries[1].id).unwrap()
    );
    assert!(catalog.path("/root/file.txt").is_err());
}
