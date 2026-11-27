use super::{
    auto_save_commands::{auto_save, AutoSaveRequest},
    commands::{save_to_path, SaveRequest},
    disk_commands::{accept_preview, read_preview},
    disk_state::{DiskState, PendingDiskRead},
    encoding_commands::redecode,
    history_commands::open_known_path,
    snapshots::{FileSnapshots, SnapshotStore},
    storage, FileSessions,
};
use std::{fs, sync::Mutex};

fn request(id: &str, version: &str) -> SaveRequest {
    serde_json::from_value(serde_json::json!({"id":id,"text":"new", "name":"file","saveAs":false,"encoding":"utf-8","version":version})).unwrap()
}

#[test]
fn unconfirmed_path_blocks_manual_auto_reload_redecode_and_late_ticket_without_changing_baseline() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("file");
    fs::write(&path, "saved").unwrap();
    let files = FileSessions::default();
    let disk = DiskState::default();
    let opened = open_known_path(&files, &path).unwrap();
    let pending = read_preview(&files, &disk, &opened.id).unwrap();
    let baseline = files.0.lock().unwrap()[&opened.id].clone();
    files
        .0
        .lock()
        .unwrap()
        .get_mut(&opened.id)
        .unwrap()
        .path_uncertain = true;
    let history = FileSnapshots(Mutex::new(SnapshotStore::load(
        folder.path().join("history"),
        folder.path().join("prefs"),
    )));
    assert_eq!(
        save_to_path(
            &files,
            &history,
            request(&opened.id, &opened.version),
            Some(path.clone()),
            false
        )
        .err()
        .unwrap()
        .code,
        "workspaceRenameIncomplete"
    );
    let auto: AutoSaveRequest = serde_json::from_value(serde_json::json!({"id":opened.id,"text":"new","version":opened.version,"encoding":"utf-8"})).unwrap();
    assert_eq!(
        auto_save(&files, &history, auto).err().unwrap().code,
        "workspaceRenameIncomplete"
    );
    assert_eq!(
        read_preview(&files, &disk, &opened.id).err().unwrap().code,
        "workspaceRenameIncomplete"
    );
    assert_eq!(
        redecode(&files, &opened.id, "utf-8").err().unwrap().code,
        "workspaceRenameIncomplete"
    );
    assert!(accept_preview(&files, &disk, &opened.id, &pending.ticket).is_err());
    // A late read whose path/version still match may not recreate a usable ticket or
    // clear the guard by installing a fresh FileRecord (whose initial flag is false).
    let (loaded, _) = storage::read_document(&path, None).unwrap();
    disk.0.lock().unwrap().previews.insert(
        opened.id.clone(),
        PendingDiskRead {
            ticket: "late".into(),
            previous: baseline.clone(),
            loaded,
        },
    );
    assert_eq!(
        accept_preview(&files, &disk, &opened.id, "late")
            .err()
            .unwrap()
            .code,
        "diskChangedAgain"
    );
    let after = files.0.lock().unwrap()[&opened.id].clone();
    assert!(after.path_uncertain);
    assert_eq!(after.path, baseline.path);
    assert_eq!(after.version, baseline.version);
    assert_eq!(after.saved_text, baseline.saved_text);
    assert_eq!(fs::read_to_string(path).unwrap(), "saved");
}

#[test]
fn ordinary_save_released_before_acquiring_the_lock_cannot_recreate_a_closed_document() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("file");
    fs::write(&path, "saved").unwrap();
    let files = FileSessions::default();
    let opened = open_known_path(&files, &path).unwrap();
    let captured = request(&opened.id, &opened.version);
    files.0.lock().unwrap().remove(&opened.id);
    let history = FileSnapshots(Mutex::new(SnapshotStore::load(
        folder.path().join("history"),
        folder.path().join("prefs"),
    )));
    assert_eq!(
        save_to_path(&files, &history, captured, Some(path.clone()), false)
            .err()
            .unwrap()
            .code,
        "missingDocument"
    );
    assert!(files.0.lock().unwrap().is_empty());
    assert_eq!(fs::read_to_string(path).unwrap(), "saved");
}
