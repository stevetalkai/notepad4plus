use super::{
    disk_commands::{accept_preview, read_preview},
    disk_state::{inspect, DiskState, InspectDocument},
    storage, FileSessions,
};
use std::{fs, path::Path};

fn open(state: &FileSessions, id: &str, path: &Path) -> String {
    let (record, _) = storage::read_document(path, None).unwrap();
    let version = record.version.clone();
    state.0.lock().unwrap().insert(id.into(), record);
    version
}
fn check(
    state: &FileSessions,
    disk: &DiskState,
    id: &str,
    version: &str,
) -> super::disk_state::DiskStatus {
    inspect(
        state,
        disk,
        vec![InspectDocument {
            id: id.into(),
            version: version.into(),
        }],
    )
    .unwrap()
    .remove(0)
}

#[test]
fn repeated_checks_cache_disk_bytes_and_detect_changed_or_missing_files_without_changing_the_save_base(
) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("file.txt");
    fs::write(&path, "old").unwrap();
    let state = FileSessions::default();
    let disk = DiskState::default();
    let version = open(&state, "doc", &path);
    assert_eq!(check(&state, &disk, "doc", &version).kind, "unchanged");
    assert_eq!(check(&state, &disk, "doc", &version).kind, "unchanged");
    assert_eq!(disk.0.lock().unwrap().reads, 1);
    fs::write(&path, "new 中文").unwrap();
    let changed = check(&state, &disk, "doc", &version);
    assert_eq!(changed.kind, "changed");
    assert!(changed.version.is_some());
    assert_eq!(state.0.lock().unwrap()["doc"].version, version);
    assert_eq!(
        check(&state, &disk, "doc", &version).version,
        changed.version
    );
    assert_eq!(disk.0.lock().unwrap().reads, 2);
    fs::remove_file(&path).unwrap();
    assert_eq!(check(&state, &disk, "doc", &version).kind, "missing");
    assert_eq!(state.0.lock().unwrap()["doc"].version, version);
}

#[test]
fn reading_for_comparison_never_changes_disk_bytes_or_the_open_documents_save_base() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("file.txt");
    fs::write(&path, "old").unwrap();
    let state = FileSessions::default();
    let disk = DiskState::default();
    let version = open(&state, "doc", &path);
    fs::write(&path, "changed 中文").unwrap();
    let preview = read_preview(&state, &disk, "doc").unwrap();
    assert_eq!(preview.document.text, "changed 中文");
    assert_eq!(state.0.lock().unwrap()["doc"].version, version);
    assert_eq!(fs::read_to_string(&path).unwrap(), "changed 中文");
    assert_eq!(
        storage::write_document(&path, "local edit", "utf-8", Some(&version))
            .unwrap_err()
            .code,
        "externalChange"
    );
    let accepted = accept_preview(&state, &disk, "doc", &preview.ticket).unwrap();
    assert_eq!(accepted.version, preview.document.version);
    assert_eq!(fs::read_to_string(&path).unwrap(), "changed 中文");
    // A frontend that edited during acceptance still compares against its older base.
    assert_eq!(check(&state, &disk, "doc", &version).kind, "changed");
    assert_eq!(
        check(&state, &disk, "doc", &accepted.version).kind,
        "unchanged"
    );
    assert_eq!(
        accept_preview(&state, &disk, "doc", &preview.ticket)
            .err()
            .unwrap()
            .code,
        "staleDiskPreview"
    );
}

#[test]
fn later_disk_change_or_deletion_refuses_accepting_the_earlier_preview() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("file.txt");
    fs::write(&path, "old").unwrap();
    let state = FileSessions::default();
    let disk = DiskState::default();
    let version = open(&state, "doc", &path);
    let preview = read_preview(&state, &disk, "doc").unwrap();
    fs::write(&path, "newer").unwrap();
    assert_eq!(
        accept_preview(&state, &disk, "doc", &preview.ticket)
            .err()
            .unwrap()
            .code,
        "diskChangedAgain"
    );
    assert_eq!(state.0.lock().unwrap()["doc"].version, version);
    fs::remove_file(&path).unwrap();
    assert!(accept_preview(&state, &disk, "doc", &preview.ticket).is_err());
    assert_eq!(state.0.lock().unwrap()["doc"].version, version);
}

#[test]
fn unknown_ids_forged_tickets_outdated_tickets_and_paths_cannot_authorize_reads_or_acceptance() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("file.txt");
    fs::write(&path, "text").unwrap();
    let state = FileSessions::default();
    let disk = DiskState::default();
    let version = open(&state, "doc", &path);
    assert!(read_preview(&state, &disk, path.to_str().unwrap()).is_err());
    assert!(inspect(
        &state,
        &disk,
        vec![InspectDocument {
            id: "/private/other".into(),
            version: "fake".into()
        }]
    )
    .unwrap()
    .is_empty());
    assert!(serde_json::from_value::<InspectDocument>(
        serde_json::json!({"id":"doc","version":"fake","path":"/private/other"})
    )
    .is_err());
    let first = read_preview(&state, &disk, "doc").unwrap();
    let second = read_preview(&state, &disk, "doc").unwrap();
    assert!(accept_preview(&state, &disk, "doc", "forged").is_err());
    assert!(accept_preview(&state, &disk, "doc", &first.ticket).is_err());
    assert_eq!(state.0.lock().unwrap()["doc"].version, version);
    assert!(accept_preview(&state, &disk, "doc", &second.ticket).is_ok());
}

#[test]
fn saving_as_a_different_file_or_closing_the_document_invalidates_the_pending_read() {
    let dir = tempfile::tempdir().unwrap();
    let a = dir.path().join("a.txt");
    let b = dir.path().join("b.txt");
    fs::write(&a, "same").unwrap();
    fs::write(&b, "same").unwrap();
    let state = FileSessions::default();
    let disk = DiskState::default();
    open(&state, "doc", &a);
    let preview = read_preview(&state, &disk, "doc").unwrap();
    open(&state, "doc", &b); // Identical bytes but a different save destination.
    assert_eq!(
        accept_preview(&state, &disk, "doc", &preview.ticket)
            .err()
            .unwrap()
            .code,
        "diskChangedAgain"
    );
    let preview = read_preview(&state, &disk, "doc").unwrap();
    state.0.lock().unwrap().remove("doc");
    disk.0.lock().unwrap().forget("doc");
    assert!(accept_preview(&state, &disk, "doc", &preview.ticket).is_err());
    assert_eq!(fs::read_to_string(a).unwrap(), "same");
    assert_eq!(fs::read_to_string(b).unwrap(), "same");
}

#[test]
fn grown_files_and_non_files_are_reported_without_replacing_open_records() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("file.txt");
    fs::write(&path, "old").unwrap();
    let state = FileSessions::default();
    let disk = DiskState::default();
    let version = open(&state, "doc", &path);
    fs::OpenOptions::new()
        .write(true)
        .open(&path)
        .unwrap()
        .set_len(super::stream::MAX_BYTES + 1)
        .unwrap();
    assert_eq!(check(&state, &disk, "doc", &version).kind, "unreadable");
    assert!(read_preview(&state, &disk, "doc").is_err());
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    assert_eq!(check(&state, &disk, "doc", &version).kind, "unreadable");
    assert_eq!(state.0.lock().unwrap()["doc"].version, version);
}

#[cfg(unix)]
#[test]
fn same_size_atomic_replacement_and_permission_changes_are_detected() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("file.txt");
    fs::write(&path, "old").unwrap();
    let state = FileSessions::default();
    let disk = DiskState::default();
    let version = open(&state, "doc", &path);
    check(&state, &disk, "doc", &version);
    let replacement = dir.path().join("replacement.txt");
    fs::write(&replacement, "new").unwrap();
    fs::rename(replacement, &path).unwrap();
    assert_eq!(check(&state, &disk, "doc", &version).kind, "changed");
    fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
    assert!(check(&state, &disk, "doc", &version).read_only);
    fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(!check(&state, &disk, "doc", &version).read_only);
}
