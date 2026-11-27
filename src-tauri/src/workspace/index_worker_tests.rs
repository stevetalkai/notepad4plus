use super::{
    annotation_tests::Fixture,
    index_controller::IndexController,
    index_models::INDEX_LIMIT,
    index_service_tests::wait_ready,
    index_tests::{attach, change, request, root},
    index_worker::{reconcile_interval, Maintenance, Worker},
};
use notify::{
    event::{CreateKind, ModifyKind, RenameMode},
    EventKind,
};
use std::{
    fs,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

#[test]
fn structural_update_scans_only_changed_subtree_not_unrelated_files() {
    let fixture = Fixture::new();
    let (index, worker, _) = attach(&fixture, INDEX_LIMIT);
    fs::create_dir_all(fixture.root_path.join("changed/deep")).unwrap();
    fs::write(fixture.root_path.join("changed/deep/new.txt"), "new").unwrap();
    fs::write(fixture.root_path.join("unrelated.txt"), "not notified").unwrap();
    worker.apply(change(
        &fixture,
        EventKind::Create(CreateKind::Folder),
        &["changed"],
    ));
    assert_eq!(index.find(&request(&fixture, "new.txt")).unwrap().total, 1);
    assert_eq!(
        index
            .find(&request(&fixture, "unrelated.txt"))
            .unwrap()
            .total,
        0
    );
    worker.full_scan(true);
    assert_eq!(
        index
            .find(&request(&fixture, "unrelated.txt"))
            .unwrap()
            .total,
        1
    );
}

#[test]
fn rename_removes_old_subtree_before_adding_new_members_at_cap() {
    let fixture = Fixture::new();
    fs::create_dir(fixture.root_path.join("old")).unwrap();
    fs::write(fixture.root_path.join("old/a.txt"), "").unwrap();
    let (index, worker, _) = attach(&fixture, 2);
    fs::rename(fixture.root_path.join("old"), fixture.root_path.join("new")).unwrap();
    worker.apply(change(
        &fixture,
        EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
        &["new", "old"],
    ));
    assert_eq!(index.find(&request(&fixture, "/new/")).unwrap().total, 1);
    assert_eq!(index.find(&request(&fixture, "/old/")).unwrap().total, 0);
    assert_eq!(index.snapshot().unwrap().indexed_count, 2);
    assert!(!index.snapshot().unwrap().is_truncated);
}

#[test]
fn empty_directory_change_refreshes_tree_without_changing_index_revision() {
    let fixture = Fixture::new();
    let (index, worker, events) = attach(&fixture, INDEX_LIMIT);
    let revision = index.snapshot().unwrap().revision;
    events.lock().unwrap().clear();
    fs::create_dir(fixture.root_path.join("empty")).unwrap();
    worker.apply(change(
        &fixture,
        EventKind::Create(CreateKind::Folder),
        &["empty"],
    ));
    let published = events.lock().unwrap();
    assert_eq!(published.len(), 1);
    assert!(published[0].tree_changed);
    assert_eq!(published[0].revision, revision);
}

#[test]
fn content_change_keeps_document_text_saved_baseline_index_ids_and_tree_unchanged() {
    let fixture = Fixture::new();
    let (index, worker, events) = attach(&fixture, INDEX_LIMIT);
    let before = index.find(&request(&fixture, "")).unwrap();
    let baseline = fixture.documents.0.lock().unwrap()[&fixture.document.id]
        .saved_text
        .clone();
    events.lock().unwrap().clear();
    fs::write(fixture.root_path.join("file.txt"), "external new content").unwrap();
    worker.apply(change(
        &fixture,
        EventKind::Modify(ModifyKind::Any),
        &["file.txt"],
    ));
    assert!(events.lock().unwrap().is_empty());
    let after = index.find(&request(&fixture, "")).unwrap();
    assert_eq!(after.revision, before.revision);
    assert_eq!(after.entries[0].id, before.entries[0].id);
    assert!(Arc::ptr_eq(
        &baseline,
        &fixture.documents.0.lock().unwrap()[&fixture.document.id].saved_text
    ));
    assert_eq!(&*baseline, fixture.document.text);
}

#[test]
fn structural_atomic_file_replacement_preserves_index_id_and_revision() {
    let fixture = Fixture::new();
    let (index, worker, events) = attach(&fixture, INDEX_LIMIT);
    let before = index.find(&request(&fixture, "file.txt")).unwrap();
    fs::write(fixture.root_path.join(".temporary-save"), "new").unwrap();
    fs::rename(
        fixture.root_path.join(".temporary-save"),
        fixture.root_path.join("file.txt"),
    )
    .unwrap();
    worker.apply(change(
        &fixture,
        EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
        &[".temporary-save", "file.txt"],
    ));
    let after = index.find(&request(&fixture, "file.txt")).unwrap();
    assert_eq!(after.revision, before.revision);
    assert_eq!(after.entries[0].id, before.entries[0].id);
    assert!(events.lock().unwrap().last().unwrap().tree_changed);
}

#[test]
fn timer_checks_root_every_two_seconds_and_windows_catalog_every_sixty_seconds() {
    let start = Instant::now();
    let mut windows = Maintenance::new(start, Some(Duration::from_secs(60)));
    assert_eq!(
        windows.due(start + Duration::from_millis(1999)),
        (false, false)
    );
    assert_eq!(windows.due(start + Duration::from_secs(2)), (true, false));
    assert_eq!(windows.due(start + Duration::from_secs(59)), (true, false));
    assert_eq!(windows.due(start + Duration::from_secs(60)), (false, true));
    assert_eq!(windows.due(start + Duration::from_secs(120)), (true, true));
    let mut other = Maintenance::new(start, None);
    assert_eq!(other.due(start + Duration::from_secs(120)), (true, false));
    #[cfg(windows)]
    assert_eq!(reconcile_interval(), Some(Duration::from_secs(60)));
    #[cfg(not(windows))]
    assert_eq!(reconcile_interval(), None);
}

#[test]
fn periodic_reconciliation_refreshes_tree_even_without_index_membership_change() {
    let fixture = Fixture::new();
    let (index, worker, events) = attach(&fixture, INDEX_LIMIT);
    let revision = index.snapshot().unwrap().revision;
    events.lock().unwrap().clear();
    fs::create_dir(fixture.root_path.join("empty-outside-index")).unwrap();
    worker.full_scan(true);
    let published = events.lock().unwrap();
    assert_eq!(published.last().unwrap().revision, revision);
    assert!(published.last().unwrap().tree_changed);
    assert_eq!(published.last().unwrap().indexed_count, 1);
}

#[test]
fn superseded_scan_cannot_publish_old_membership() {
    let fixture = Fixture::new();
    let controller = IndexController::manual(root(&fixture), INDEX_LIMIT);
    let generation = controller.generation.clone();
    let once = Arc::new(AtomicBool::new(false));
    let worker = Worker::new(
        &controller,
        Arc::new(move |_| {
            if !once.swap(true, Ordering::AcqRel) {
                generation.fetch_add(1, Ordering::AcqRel);
            }
        }),
    );
    worker.full_scan(false);
    assert_eq!(controller.snapshot().unwrap().indexed_count, 0);
    assert_eq!(controller.snapshot().unwrap().revision, 0);
    worker.full_scan(false);
    assert_eq!(controller.snapshot().unwrap().indexed_count, 1);
}

#[test]
fn root_replacement_keeps_old_catalog_and_reports_warning_without_scanning_new_root() {
    let fixture = Fixture::new();
    let (index, worker, events) = attach(&fixture, INDEX_LIMIT);
    let before = index.snapshot().unwrap();
    fs::rename(&fixture.root_path, fixture.base.join("moved-root")).unwrap();
    fs::create_dir(&fixture.root_path).unwrap();
    fs::write(fixture.root_path.join("not-authorized.txt"), "").unwrap();
    assert!(!worker.check_root());
    let after = index.snapshot().unwrap();
    assert_eq!(after.revision, before.revision);
    assert_eq!(after.warnings[0].code, "workspaceIndexRead");
    assert_eq!(
        index
            .find(&request(&fixture, "not-authorized"))
            .unwrap()
            .total,
        0
    );
    let count = events.lock().unwrap().len();
    assert!(!worker.check_root());
    assert_eq!(events.lock().unwrap().len(), count);
}

#[test]
fn canceled_worker_cannot_modify_shared_state_or_warning_after_restart() {
    let fixture = Fixture::new();
    let (old, worker, events) = attach(&fixture, INDEX_LIMIT);
    old.cancel();
    let revision = old.snapshot().unwrap().revision;
    let event_count = events.lock().unwrap().len();
    fs::rename(&fixture.root_path, fixture.base.join("moved-root")).unwrap();
    fs::create_dir(&fixture.root_path).unwrap();
    worker.check_root();
    assert!(worker.watch().is_none());
    worker.full_scan(true);
    worker.apply(change(
        &fixture,
        EventKind::Create(CreateKind::File),
        &["new.txt"],
    ));
    assert_eq!(old.snapshot().unwrap().revision, revision);
    assert!(old.snapshot().unwrap().warnings.is_empty());
    assert_eq!(events.lock().unwrap().len(), event_count);
}

#[test]
fn native_temporary_directory_watch_updates_index_and_release_stops_worker() {
    let fixture = Fixture::new();
    let events = Arc::new(Mutex::new(Vec::new()));
    let output = events.clone();
    let controller = fixture
        .state
        .start_index(
            &fixture.root.id,
            Arc::new(move |event| output.lock().unwrap().push(event)),
        )
        .unwrap();
    wait_ready(&controller);
    assert!(controller.snapshot().unwrap().warnings.is_empty());
    fs::write(fixture.root_path.join("watched.txt"), "").unwrap();
    let deadline = Instant::now() + Duration::from_secs(8);
    while controller
        .find(&request(&fixture, "watched.txt"))
        .unwrap()
        .total
        == 0
    {
        assert!(
            Instant::now() < deadline,
            "native temporary-directory create event was not observed"
        );
        std::thread::sleep(Duration::from_millis(40));
    }
    assert!(events
        .lock()
        .unwrap()
        .iter()
        .any(|event| event.tree_changed && event.indexed_count == 2));
    fixture.state.release(&fixture.root.id).unwrap();
    assert!(controller.stop.load(Ordering::Acquire));
    let revision = controller.snapshot().unwrap().revision;
    fs::write(fixture.root_path.join("after-release.txt"), "").unwrap();
    std::thread::sleep(Duration::from_millis(250));
    assert_eq!(controller.snapshot().unwrap().revision, revision);
    assert_eq!(fixture.documents.0.lock().unwrap().len(), 1);
}
