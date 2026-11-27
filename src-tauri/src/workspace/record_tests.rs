use super::records::RecordStore;
use serde_json::{json, Value};
use std::{fs, path::Path};

fn record(path: &Path) -> Value {
    json!({"id":uuid::Uuid::new_v4().to_string(),"path":path})
}

fn stored(last: Value, recent: Vec<Value>, favorites: Vec<Value>) -> Value {
    json!({"version":1,"last":last,"recent":recent,"favorites":favorites})
}

#[test]
fn recent_contains_current_caps_at_five_and_preserves_ids_across_reload() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("records.json");
    let mut store = RecordStore::load(path.clone());
    let roots: Vec<_> = (0..7)
        .map(|index| folder.path().join(format!("root{index}")))
        .collect();
    let ids: Vec<_> = roots.iter().map(|root| store.remember(root)).collect();
    let result = store.snapshot();
    assert_eq!(result.recent.len(), 5);
    assert_eq!(result.recent[0].id, ids[6]);
    assert_eq!(store.last().unwrap().id, ids[6]);
    assert_eq!(store.remember(&roots[3]), ids[3]);
    assert_eq!(store.snapshot().recent[0].id, ids[3]);
    assert_eq!(store.snapshot().recent.len(), 5);
    let loaded = RecordStore::load(path);
    assert!(loaded.snapshot().warning.is_none());
    assert_eq!(loaded.last().unwrap().id, ids[3]);
    assert_eq!(loaded.path_for_id(&ids[3]).unwrap(), roots[3]);
    assert_eq!(loaded.snapshot().recent[0].id, ids[3]);
}

#[test]
fn favorites_are_first_have_no_count_limit_and_share_recent_identity() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("records.json");
    let mut store = RecordStore::load(path.clone());
    for index in 0..41 {
        store.toggle_favorite(&folder.path().join(format!("root{index}")));
    }
    assert_eq!(store.snapshot().favorites.len(), 41);
    let root = folder.path().join("root40");
    let id = store.snapshot().favorites[0].id.clone();
    assert_eq!(store.remember(&root), id);
    let loaded = RecordStore::load(path);
    assert_eq!(loaded.snapshot().favorites.len(), 41);
    assert_eq!(loaded.snapshot().favorites[0].id, id);
    store.toggle_favorite(&root);
    assert_eq!(store.snapshot().favorites.len(), 40);
    assert_eq!(store.last().unwrap().id, id);
}

#[test]
fn clear_recent_preserves_last_and_favorites_and_clear_last_preserves_lists() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("records.json");
    let root = folder.path().join("root");
    let mut store = RecordStore::load(path.clone());
    let id = store.remember(&root);
    store.toggle_favorite(&root);
    store.clear_recent();
    let mut loaded = RecordStore::load(path.clone());
    assert!(loaded.snapshot().recent.is_empty());
    assert_eq!(loaded.snapshot().favorites[0].id, id);
    assert_eq!(loaded.last().unwrap().id, id);
    loaded.remember(&root);
    loaded.clear_last();
    let loaded = RecordStore::load(path);
    assert!(loaded.last().is_none());
    assert_eq!(loaded.snapshot().recent[0].id, id);
    assert_eq!(loaded.snapshot().favorites[0].id, id);
}

#[test]
fn malformed_or_unsupported_records_are_never_overwritten_by_any_operation() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("records.json");
    let valid = record(folder.path());
    let mut unsupported = stored(valid.clone(), vec![valid.clone()], vec![valid]);
    unsupported["version"] = json!(2);
    for original in [
        b"{bad JSON".to_vec(),
        serde_json::to_vec(&unsupported).unwrap(),
    ] {
        fs::write(&path, &original).unwrap();
        let mut store = RecordStore::load(path.clone());
        assert_eq!(
            store.snapshot().warning.unwrap().code,
            "workspaceRecordsRead"
        );
        store.clear_recent();
        store.clear_last();
        store.remember(&folder.path().join("session-only"));
        store.toggle_favorite(&folder.path().join("session-only"));
        assert_eq!(fs::read(&path).unwrap(), original);
        assert_eq!(
            store.snapshot().warning.unwrap().code,
            "workspaceRecordsRead"
        );
        assert_eq!(store.snapshot().favorites.len(), 1);
    }
}

#[test]
fn invalid_ids_relative_paths_and_one_id_for_two_paths_protect_original_file() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("records.json");
    let a = record(&folder.path().join("a"));
    let mut b = record(&folder.path().join("b"));
    b["id"] = a["id"].clone();
    let invalid_records = [
        json!({"id":"not-an-id","path":folder.path()}),
        json!({"id":uuid::Uuid::new_v4().to_string(),"path":"relative/root"}),
        json!({"id":uuid::Uuid::new_v4().to_string(),"path":folder.path().join("../outside")}),
    ];
    let mut contents: Vec<_> = invalid_records
        .into_iter()
        .map(|invalid| stored(Value::Null, vec![invalid], vec![]))
        .collect();
    contents.push(stored(Value::Null, vec![a, b], vec![]));
    for value in contents {
        let original = serde_json::to_vec(&value).unwrap();
        fs::write(&path, &original).unwrap();
        let mut store = RecordStore::load(path.clone());
        assert_eq!(
            store.snapshot().warning.unwrap().code,
            "workspaceRecordsRead"
        );
        store.clear_recent();
        assert_eq!(fs::read(&path).unwrap(), original);
    }
}

#[test]
fn duplicate_paths_are_normalized_without_losing_favorite_or_last_identity() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("records.json");
    let last = record(folder.path());
    let duplicate = record(folder.path());
    fs::write(
        &path,
        serde_json::to_vec(&stored(
            last.clone(),
            vec![duplicate.clone(), duplicate.clone()],
            vec![duplicate.clone(), duplicate],
        ))
        .unwrap(),
    )
    .unwrap();
    let store = RecordStore::load(path);
    let snapshot = store.snapshot();
    assert!(snapshot.warning.is_none());
    assert_eq!(snapshot.recent.len(), 1);
    assert_eq!(snapshot.favorites.len(), 1);
    assert_eq!(snapshot.recent[0].id, last["id"].as_str().unwrap());
    assert_eq!(snapshot.favorites[0].id, snapshot.recent[0].id);
}

#[test]
fn write_failure_keeps_memory_and_later_success_persists_every_list() {
    let folder = tempfile::tempdir().unwrap();
    let parent = folder.path().join("config");
    let path = parent.join("records.json");
    let root = folder.path().join("root");
    let mut store = RecordStore::load(path.clone());
    fs::write(&parent, "blocks configuration directory").unwrap();
    let id = store.remember(&root);
    store.toggle_favorite(&root);
    assert_eq!(
        store.snapshot().warning.unwrap().code,
        "workspaceRecordsWrite"
    );
    assert_eq!(store.snapshot().recent[0].id, id);
    assert_eq!(store.snapshot().favorites[0].id, id);
    assert_eq!(store.last().unwrap().id, id);
    fs::remove_file(&parent).unwrap();
    store.remember(&root);
    assert!(store.snapshot().warning.is_none());
    let loaded = RecordStore::load(path);
    assert_eq!(loaded.last().unwrap().id, id);
    assert_eq!(loaded.snapshot().favorites[0].id, id);
}

#[test]
fn external_configuration_changes_are_not_overwritten_and_memory_is_preserved() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("records.json");
    let mut store = RecordStore::load(path.clone());
    let first = store.remember(&folder.path().join("first"));
    let original = fs::read(&path).unwrap();
    let changed = b"external invalid replacement";
    fs::write(&path, changed).unwrap();
    store.toggle_favorite(&folder.path().join("first"));
    store.remember(&folder.path().join("second"));
    store.clear_recent();
    assert_eq!(fs::read(&path).unwrap(), changed);
    assert_eq!(
        store.snapshot().warning.unwrap().code,
        "workspaceRecordsWrite"
    );
    assert_eq!(store.snapshot().favorites[0].id, first);
    assert!(store.last().is_some());
    // Returning the exact unchanged configuration allows a later explicit retry.
    fs::write(&path, original).unwrap();
    store.remember(&folder.path().join("second"));
    assert!(store.snapshot().warning.is_none());
    let loaded = RecordStore::load(path);
    assert_eq!(loaded.snapshot().favorites[0].id, first);
}

#[test]
fn removed_recent_only_identity_cannot_resolve_and_paths_are_not_record_ids() {
    let folder = tempfile::tempdir().unwrap();
    let mut store = RecordStore::default();
    let first = store.remember(&folder.path().join("first"));
    store.remember(&folder.path().join("current"));
    assert!(store.path_for_id(&first).is_some());
    store.clear_recent();
    assert!(store.path_for_id(&first).is_none());
    assert!(store.path_for_id(folder.path().to_str().unwrap()).is_none());
}

#[test]
fn public_records_only_expose_the_stable_display_contract() {
    let folder = tempfile::tempdir().unwrap();
    let mut store = RecordStore::default();
    store.remember(&folder.path().join("目录名称"));
    let value = serde_json::to_value(store.snapshot()).unwrap();
    let record = &value["recent"][0];
    assert_eq!(record.as_object().unwrap().len(), 3);
    assert_eq!(record["name"], "目录名称");
    assert!(value["warning"].is_null());
    assert!(record.get("rootId").is_none());
}

#[test]
#[cfg(unix)]
fn linked_or_fifo_configuration_is_not_read_written_or_blocked() {
    use std::{
        ffi::CString,
        os::unix::{ffi::OsStrExt, fs::symlink},
        time::Instant,
    };
    let folder = tempfile::tempdir().unwrap();
    let target = folder.path().join("target.json");
    fs::write(&target, b"original target").unwrap();
    let link = folder.path().join("link.json");
    symlink(&target, &link).unwrap();
    let pipe = folder.path().join("pipe");
    let native_path = CString::new(pipe.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(native_path.as_ptr(), 0o600) }, 0);
    let start = Instant::now();
    for path in [link, pipe] {
        let mut store = RecordStore::load(path);
        assert_eq!(
            store.snapshot().warning.unwrap().code,
            "workspaceRecordsRead"
        );
        store.clear_recent();
        store.remember(folder.path());
    }
    assert!(start.elapsed().as_secs() < 2);
    assert_eq!(fs::read(&target).unwrap(), b"original target");
}
