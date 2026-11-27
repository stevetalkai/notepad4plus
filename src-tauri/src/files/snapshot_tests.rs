use super::{
    codec,
    snapshot_commands::known_record,
    snapshot_preferences::Preferences,
    snapshots::{write_document_with_history, FileSnapshots, SnapshotStore},
    storage, FileSessions, MAX_FILE_BYTES,
};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

fn store(root: &Path) -> SnapshotStore {
    SnapshotStore::load(root.join("history"), root.join("config/preferences.json"))
}

fn file(root: &Path, name: &str) -> PathBuf {
    let path = root.join(name);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, b"original").unwrap();
    path.canonicalize().unwrap()
}

fn snapshot_folder(store: &SnapshotStore, id: &str) -> PathBuf {
    fs::read_dir(&store.root)
        .unwrap()
        .map(|entry| entry.unwrap().path().join(id))
        .find(|path| path.is_dir())
        .unwrap()
}

#[test]
fn equal_names_use_distinct_full_paths_and_deleted_source_keeps_history() {
    let root = tempfile::tempdir().unwrap();
    let store = store(root.path());
    let first = file(root.path(), "first/document.txt");
    let second = file(root.path(), "second/document.txt");
    let a = store.save(&first, b"first", "utf-8", false).unwrap();
    let b = store.save(&second, b"second", "utf-8", false).unwrap();
    assert_eq!(store.list(&first).unwrap()[0].id, a.id);
    assert_eq!(store.list(&second).unwrap()[0].id, b.id);
    assert!(store.read(&first, &b.id).is_err());
    fs::remove_file(&first).unwrap();
    assert_eq!(store.read(&first, &a.id).unwrap().text, "first");
    assert_eq!(fs::read(&second).unwrap(), b"original");
}

#[test]
fn all_supported_encodings_and_mixed_endings_round_trip_without_substitution() {
    let root = tempfile::tempdir().unwrap();
    let store = store(root.path());
    let path = file(root.path(), "document.txt");
    for (encoding, text) in [
        ("utf-8", "你好😀\r\n第二行\n尾\r"),
        ("utf-16le", "你好😀\r\n尾\n"),
        ("utf-16be", "你好😀\r尾\n"),
        ("latin-1", "café\r\nfin\n"),
        ("windows-1252", "€café\n"),
        ("gbk", "你好\r\n尾\n"),
        ("gb18030", "你好😀\r尾\n"),
        ("big5", "繁體中文\n"),
        ("shift-jis", "日本語\n"),
        ("windows-949", "한국어\n"),
    ] {
        for bom in [false, true] {
            let bytes = codec::encode(text, encoding, bom).unwrap();
            let actual_bom = codec::has_bom(&bytes, encoding);
            let info = store.save(&path, &bytes, encoding, actual_bom).unwrap();
            let loaded = store.read(&path, &info.id).unwrap();
            assert_eq!(loaded.text, text);
            assert_eq!(loaded.info.encoding, encoding);
            assert_eq!(loaded.info.bom, actual_bom);
            assert_eq!(loaded.info.bytes, bytes.len() as u64);
        }
    }
    assert_eq!(fs::read(&path).unwrap(), b"original");
}

#[test]
fn rapid_saves_are_unique_ordered_and_pruned_with_metadata() {
    let root = tempfile::tempdir().unwrap();
    let store = store(root.path());
    let path = file(root.path(), "document.txt");
    let mut created = vec![];
    for index in 0..9 {
        created.push(
            store
                .save(&path, index.to_string().as_bytes(), "utf-8", false)
                .unwrap(),
        );
    }
    let items = store.list(&path).unwrap();
    assert_eq!(items.len(), 5);
    assert!(items
        .windows(2)
        .all(|pair| pair[0].created_at_millis > pair[1].created_at_millis));
    assert_eq!(items[0].id, created[8].id);
    assert_eq!(store.read(&path, &items[0].id).unwrap().text, "8");
    assert!(store.read(&path, &created[0].id).is_err());
    let parent = snapshot_folder(&store, &items[0].id)
        .parent()
        .unwrap()
        .to_owned();
    assert_eq!(fs::read_dir(parent).unwrap().count(), 5);
}

#[test]
fn retention_change_persists_and_prunes_all_files_without_touching_other_folders() {
    let root = tempfile::tempdir().unwrap();
    let mut store = store(root.path());
    store.set_retention(10).unwrap();
    let first = file(root.path(), "first.txt");
    let second = file(root.path(), "second.txt");
    for index in 0..8 {
        for path in [&first, &second] {
            store
                .save(path, index.to_string().as_bytes(), "utf-8", false)
                .unwrap();
        }
    }
    fs::create_dir(store.root.join("unmanaged")).unwrap();
    fs::write(store.root.join("unmanaged/keep.txt"), "keep").unwrap();
    assert!(store.set_retention(3).unwrap().warning.is_none());
    assert_eq!(store.list(&first).unwrap().len(), 3);
    assert_eq!(store.list(&second).unwrap().len(), 3);
    assert_eq!(
        fs::read(store.root.join("unmanaged/keep.txt")).unwrap(),
        b"keep"
    );
    assert!(store.set_retention(2).is_err());
    assert!(store.set_retention(11).is_err());
    let reloaded = SnapshotStore::load(
        store.root.clone(),
        root.path().join("config/preferences.json"),
    );
    assert_eq!(reloaded.preferences().retention, 3);
}

#[test]
fn malformed_and_future_preferences_are_preserved_and_failed_updates_keep_old_count() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("preferences.json");
    for text in ["broken", "{\"version\":2,\"retention\":8}"] {
        fs::write(&path, text).unwrap();
        let mut prefs = Preferences::load(path.clone());
        assert_eq!(prefs.retention, 5);
        assert!(prefs.warning.is_some());
        assert!(prefs.set(8).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), text);
    }
    for (raw, count) in [(0, 3), (30, 10)] {
        fs::write(&path, format!("{{\"version\":1,\"retention\":{raw}}}")).unwrap();
        assert_eq!(Preferences::load(path.clone()).retention, count);
    }
    let blocked_parent = root.path().join("blocked");
    let mut prefs = Preferences::load(blocked_parent.join("preferences.json"));
    fs::write(blocked_parent, "blocking file").unwrap();
    assert!(prefs.set(8).is_err());
    assert_eq!(prefs.retention, 5);
}

#[test]
fn manual_save_creates_exact_new_content_and_failure_preserves_original_file() {
    let root = tempfile::tempdir().unwrap();
    let snapshots = FileSnapshots(Mutex::new(store(root.path())));
    let path = file(root.path(), "document.txt");
    let before = storage::current_version(&path).unwrap().unwrap();
    let written =
        write_document_with_history(&snapshots, &path, "new\r\ntext\n", "utf-8", Some(&before))
            .unwrap();
    assert_eq!(
        storage::current_version(&path).unwrap().unwrap(),
        written.version
    );
    let locked = snapshots.0.lock().unwrap();
    let info = locked.list(&path).unwrap()[0].clone();
    assert_eq!(locked.read(&path, &info.id).unwrap().text, "new\r\ntext\n");
    drop(locked);
    let blocked = root.path().join("blocked-history");
    fs::write(&blocked, "blocked").unwrap();
    let failed = FileSnapshots(Mutex::new(SnapshotStore::load(
        blocked,
        root.path().join("other-preferences.json"),
    )));
    let error = write_document_with_history(
        &failed,
        &path,
        "must not overwrite",
        "utf-8",
        Some(&written.version),
    )
    .unwrap_err();
    assert_eq!(error.code, "snapshot");
    assert_eq!(fs::read(&path).unwrap(), b"new\r\ntext\n");
    assert_eq!(
        fs::read_dir(root.path())
            .unwrap()
            .filter(|entry| entry
                .as_ref()
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with(".tmp"))
            .count(),
        0
    );
}

#[test]
fn invalid_encoding_stale_version_and_readonly_fail_before_creating_history() {
    let root = tempfile::tempdir().unwrap();
    let snapshots = FileSnapshots(Mutex::new(store(root.path())));
    let path = file(root.path(), "document.txt");
    let before = storage::current_version(&path).unwrap().unwrap();
    assert_eq!(
        write_document_with_history(&snapshots, &path, "你好", "latin-1", Some(&before))
            .unwrap_err()
            .code,
        "unrepresentable"
    );
    assert_eq!(
        write_document_with_history(&snapshots, &path, "new", "utf-8", Some("stale"))
            .unwrap_err()
            .code,
        "externalChange"
    );
    let mut permissions = fs::metadata(&path).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&path, permissions).unwrap();
    assert_eq!(
        write_document_with_history(&snapshots, &path, "new", "utf-8", Some(&before))
            .unwrap_err()
            .code,
        "readOnly"
    );
    assert!(snapshots.0.lock().unwrap().list(&path).unwrap().is_empty());
    assert_eq!(fs::read(&path).unwrap(), b"original");
}

#[test]
fn external_write_during_history_copy_is_not_overwritten() {
    let root = tempfile::tempdir().unwrap();
    let store = store(root.path());
    let path = file(root.path(), "document.txt");
    let before = storage::current_version(&path).unwrap().unwrap();
    let error = storage::write_document_with_before_commit(
        &path,
        "proposed",
        "utf-8",
        Some(&before),
        |bytes, bom| {
            store.save(&path, bytes, "utf-8", bom)?;
            fs::write(&path, "later external edit")?;
            Ok(())
        },
    )
    .unwrap_err();
    assert_eq!(error.code, "externalChange");
    assert_eq!(fs::read(&path).unwrap(), b"later external edit");
    assert_eq!(
        store
            .read(&path, &store.list(&path).unwrap()[0].id)
            .unwrap()
            .text,
        "proposed"
    );
}

#[test]
fn opaque_ids_cannot_escape_or_read_delete_another_files_history() {
    let root = tempfile::tempdir().unwrap();
    let store = store(root.path());
    let first = file(root.path(), "first.txt");
    let second = file(root.path(), "second.txt");
    let a = store.save(&first, b"first", "utf-8", false).unwrap();
    let b = store.save(&second, b"second", "utf-8", false).unwrap();
    for id in ["../second.txt", "/tmp/document.txt", "not-an-id"] {
        assert_eq!(store.read(&first, id).unwrap_err().code, "snapshotId");
        assert!(store.delete(&first, id).is_err());
    }
    assert!(store.delete(&first, &b.id).is_err());
    store.delete(&first, &a.id).unwrap();
    assert!(store.list(&first).unwrap().is_empty());
    assert_eq!(store.read(&second, &b.id).unwrap().text, "second");
    let state = FileSessions::default();
    assert!(known_record(&state, &first.to_string_lossy()).is_err());
    let record = storage::read_document(&first, None).unwrap().0;
    state.0.lock().unwrap().insert("known-id".into(), record);
    assert_eq!(known_record(&state, "known-id").unwrap().path, first);
    state.0.lock().unwrap().clear();
    assert!(known_record(&state, "known-id").is_err());
}

#[test]
fn corrupted_or_grown_snapshot_content_is_rejected_and_pending_entries_are_hidden() {
    let root = tempfile::tempdir().unwrap();
    let store = store(root.path());
    let path = file(root.path(), "document.txt");
    let info = store.save(&path, b"old", "utf-8", false).unwrap();
    let folder = snapshot_folder(&store, &info.id);
    let content = folder.join("content.bin");
    fs::write(&content, b"bad").unwrap();
    assert_eq!(
        store.read(&path, &info.id).unwrap_err().code,
        "snapshotCorrupt"
    );
    fs::File::create(&content)
        .unwrap()
        .set_len(MAX_FILE_BYTES + 1)
        .unwrap();
    assert_eq!(store.read(&path, &info.id).unwrap_err().code, "tooLarge");
    fs::create_dir(folder.parent().unwrap().join(".pending-incomplete")).unwrap();
    assert_eq!(store.list(&path).unwrap().len(), 1);
    fs::write(folder.join("metadata.json"), "invalid").unwrap();
    assert_eq!(
        store.read(&path, &info.id).unwrap_err().code,
        "snapshotCorrupt"
    );
    assert!(store.list(&path).is_err());
    assert!(content.exists());
}

#[cfg(unix)]
#[test]
fn non_utf8_paths_do_not_collide_and_symlinked_history_is_rejected() {
    use std::{
        ffi::OsString,
        os::unix::{ffi::OsStringExt, fs::symlink},
    };
    let root = tempfile::tempdir().unwrap();
    let store = store(root.path());
    let first = root.path().join(OsString::from_vec(vec![b'f', 0xff]));
    let second = root.path().join(OsString::from_vec(vec![b'f', 0xfe]));
    assert_eq!(first.to_string_lossy(), second.to_string_lossy());
    let a = store.save(&first, b"first", "utf-8", false).unwrap();
    let b = store.save(&second, b"second", "utf-8", false).unwrap();
    assert_eq!(store.list(&first).unwrap()[0].id, a.id);
    assert_eq!(store.list(&second).unwrap()[0].id, b.id);
    let folder = snapshot_folder(&store, &a.id);
    let parent = folder.parent().unwrap();
    let moved = root.path().join("moved");
    fs::rename(parent, &moved).unwrap();
    symlink(&moved, parent).unwrap();
    assert!(store.read(&first, &a.id).is_err());
    assert!(store.save(&first, b"changed", "utf-8", false).is_err());
    assert!(store.delete(&first, &a.id).is_err());
    assert_eq!(
        fs::read(moved.join(&a.id).join("content.bin")).unwrap(),
        b"first"
    );
}
