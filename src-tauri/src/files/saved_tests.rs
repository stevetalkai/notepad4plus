use super::{
    codec,
    commands::{release, save_to_path, SaveRequest},
    disk_commands::{accept_preview, read_preview},
    disk_state::{inspect, DiskState, InspectDocument},
    encoding_commands::redecode,
    history_commands::open_known_path,
    saved_commands::read_saved,
    session_commands::restore,
    session_store::{SessionStore, StoredSession, StoredTab},
    snapshots::{FileSnapshots, SnapshotStore},
    storage, DocumentFile, FileSessions,
};
use std::{fs, path::Path, sync::Arc};

fn snapshots(folder: &Path) -> FileSnapshots {
    FileSnapshots(std::sync::Mutex::new(SnapshotStore::load(
        folder.join("snapshots"),
        folder.join("preferences.json"),
    )))
}

fn saved(state: &FileSessions, id: &str) -> DocumentFile {
    let record = state.0.lock().unwrap()[id].clone();
    read_saved(state, id, &record.version, &record.encoding).unwrap()
}

fn request(id: &str, text: &str, encoding: &str, version: Option<&str>) -> SaveRequest {
    serde_json::from_value(serde_json::json!({
        "id": id, "text": text, "name": "file.txt", "saveAs": false,
        "encoding": encoding, "version": version,
    }))
    .unwrap()
}

#[test]
fn opened_text_is_retained_with_exact_decoding_and_line_endings_and_record_clones_share_it() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("中文.txt");
    let text = "第一行😀\r\n第二行\r末行\n";
    fs::write(&path, codec::encode(text, "utf-16be", true).unwrap()).unwrap();
    let state = FileSessions::default();
    let opened = open_known_path(&state, &path).unwrap();
    let baseline = saved(&state, &opened.id);
    assert_eq!(baseline.text, text);
    assert_eq!(baseline.version, opened.version);
    assert_eq!(baseline.encoding, "utf-16be");
    assert!(baseline.bom);
    let records = state.0.lock().unwrap();
    let cloned = records[&opened.id].clone();
    assert!(Arc::ptr_eq(
        &cloned.saved_text,
        &records[&opened.id].saved_text
    ));
}

#[test]
fn unknown_ids_paths_and_outdated_versions_or_encodings_cannot_read_a_baseline() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("file.txt");
    fs::write(&path, "正文").unwrap();
    let state = FileSessions::default();
    let opened = open_known_path(&state, &path).unwrap();
    for id in ["unknown", path.to_str().unwrap()] {
        assert_eq!(
            read_saved(&state, id, &opened.version, &opened.encoding)
                .err()
                .unwrap()
                .code,
            "missingDocument"
        );
    }
    for (version, encoding) in [
        ("outdated", opened.encoding.as_str()),
        (opened.version.as_str(), "gbk"),
    ] {
        assert_eq!(
            read_saved(&state, &opened.id, version, encoding)
                .err()
                .unwrap()
                .code,
            "documentChanged"
        );
    }
    assert_eq!(fs::read_to_string(&path).unwrap(), "正文");
}

#[test]
fn external_changes_monitoring_previews_duplicate_opens_and_deletion_keep_the_saved_text() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("file.txt");
    fs::write(&path, "已保存\r\n").unwrap();
    let state = FileSessions::default();
    let disk = DiskState::default();
    let opened = open_known_path(&state, &path).unwrap();
    fs::write(&path, "外部的新内容").unwrap();
    let statuses = inspect(
        &state,
        &disk,
        vec![InspectDocument {
            id: opened.id.clone(),
            version: opened.version.clone(),
        }],
    )
    .unwrap();
    assert_eq!(statuses[0].kind, "changed");
    assert_eq!(
        read_preview(&state, &disk, &opened.id)
            .unwrap()
            .document
            .text,
        "外部的新内容"
    );
    assert_eq!(open_known_path(&state, &path).unwrap().id, opened.id);
    assert_eq!(saved(&state, &opened.id).text, "已保存\r\n");
    assert_eq!(fs::read_to_string(&path).unwrap(), "外部的新内容");
    fs::remove_file(&path).unwrap();
    assert_eq!(saved(&state, &opened.id).text, "已保存\r\n");
    assert!(!path.exists());
}

#[test]
fn successful_save_save_as_and_first_save_replace_only_the_successful_documents_baseline() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("source.txt");
    fs::write(&path, "旧内容").unwrap();
    let path = path.canonicalize().unwrap();
    let state = FileSessions::default();
    let history = snapshots(folder.path());
    let opened = open_known_path(&state, &path).unwrap();
    let written = save_to_path(
        &state,
        &history,
        request(
            &opened.id,
            "成功保存😀\r\n",
            "utf-16le",
            Some(&opened.version),
        ),
        Some(path.clone()),
        false,
    )
    .unwrap()
    .unwrap();
    assert_eq!(saved(&state, &opened.id).text, "成功保存😀\r\n");
    assert_eq!(saved(&state, &opened.id).encoding, "utf-16le");
    assert_eq!(saved(&state, &opened.id).version, written.version);
    assert_eq!(
        storage::read_document(&path, Some("utf-16le")).unwrap().1,
        "成功保存😀\r\n"
    );
    assert!(read_saved(&state, &opened.id, &opened.version, &opened.encoding).is_err());
    let copy = storage::destination(&folder.path().join("copy.txt")).unwrap();
    save_to_path(
        &state,
        &history,
        request(&opened.id, "另存为的基准", "utf-8", Some(&written.version)),
        Some(copy.clone()),
        true,
    )
    .unwrap();
    assert_eq!(saved(&state, &opened.id).text, "另存为的基准");
    assert_eq!(saved(&state, &opened.id).path, copy.to_string_lossy());
    assert_eq!(
        storage::read_document(&path, Some("utf-16le")).unwrap().1,
        "成功保存😀\r\n"
    );
    let draft = storage::destination(&folder.path().join("draft.txt")).unwrap();
    save_to_path(
        &state,
        &history,
        request("draft-id", "首次保存", "utf-8", None),
        Some(draft.clone()),
        true,
    )
    .unwrap();
    assert_eq!(saved(&state, "draft-id").text, "首次保存");
    assert_eq!(fs::read_to_string(draft).unwrap(), "首次保存");
}

#[test]
fn cancelled_invalid_readonly_or_conflicting_saves_leave_the_previous_baseline_and_disk_unchanged()
{
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("file.txt");
    fs::write(&path, "原保存内容").unwrap();
    let path = path.canonicalize().unwrap();
    let state = FileSessions::default();
    let history = snapshots(folder.path());
    let opened = open_known_path(&state, &path).unwrap();
    assert!(save_to_path(
        &state,
        &history,
        request(&opened.id, "取消的正文", "utf-8", Some(&opened.version)),
        None,
        true,
    )
    .unwrap()
    .is_none());
    for (encoding, version, code) in [
        ("unknown", opened.version.as_str(), "encoding"),
        ("utf-8", "outdated", "externalChange"),
    ] {
        assert_eq!(
            save_to_path(
                &state,
                &history,
                request(&opened.id, "失败的正文", encoding, Some(version)),
                Some(path.clone()),
                false,
            )
            .err()
            .unwrap()
            .code,
            code
        );
        assert_eq!(saved(&state, &opened.id).text, "原保存内容");
        assert_eq!(fs::read_to_string(&path).unwrap(), "原保存内容");
    }
    let original_permissions = fs::metadata(&path).unwrap().permissions();
    let mut readonly = original_permissions.clone();
    readonly.set_readonly(true);
    fs::set_permissions(&path, readonly).unwrap();
    let failed = save_to_path(
        &state,
        &history,
        request(&opened.id, "不允许保存", "utf-8", Some(&opened.version)),
        Some(path.clone()),
        false,
    );
    fs::set_permissions(&path, original_permissions).unwrap();
    assert_eq!(failed.err().unwrap().code, "readOnly");
    assert_eq!(saved(&state, &opened.id).text, "原保存内容");
    assert_eq!(fs::read_to_string(&path).unwrap(), "原保存内容");
    fs::write(&path, "外部内容").unwrap();
    assert_eq!(
        save_to_path(
            &state,
            &history,
            request(&opened.id, "冲突的正文", "utf-8", Some(&opened.version)),
            Some(path.clone()),
            false,
        )
        .err()
        .unwrap()
        .code,
        "externalChange"
    );
    assert_eq!(saved(&state, &opened.id).text, "原保存内容");
    assert_eq!(fs::read_to_string(path).unwrap(), "外部内容");
}

#[test]
fn failed_history_creation_does_not_commit_a_new_baseline_or_file_bytes() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("file.txt");
    fs::write(&path, "原文").unwrap();
    let path = path.canonicalize().unwrap();
    let state = FileSessions::default();
    let history = snapshots(folder.path());
    fs::write(folder.path().join("snapshots"), "不是目录").unwrap();
    let opened = open_known_path(&state, &path).unwrap();
    assert_eq!(
        save_to_path(
            &state,
            &history,
            request(&opened.id, "保存失败", "utf-8", Some(&opened.version)),
            Some(path.clone()),
            false,
        )
        .err()
        .unwrap()
        .code,
        "snapshot"
    );
    assert_eq!(saved(&state, &opened.id).text, "原文");
    assert_eq!(fs::read_to_string(path).unwrap(), "原文");
}

#[test]
fn accepted_reload_replaces_the_baseline_but_a_stale_reload_does_not() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("file.txt");
    fs::write(&path, "旧基准").unwrap();
    let state = FileSessions::default();
    let disk = DiskState::default();
    let opened = open_known_path(&state, &path).unwrap();
    fs::write(&path, "准备重载\r\n").unwrap();
    let preview = read_preview(&state, &disk, &opened.id).unwrap();
    assert_eq!(saved(&state, &opened.id).text, "旧基准");
    fs::write(&path, "又被修改").unwrap();
    assert!(accept_preview(&state, &disk, &opened.id, &preview.ticket).is_err());
    assert_eq!(saved(&state, &opened.id).text, "旧基准");
    let preview = read_preview(&state, &disk, &opened.id).unwrap();
    let accepted = accept_preview(&state, &disk, &opened.id, &preview.ticket).unwrap();
    assert_eq!(saved(&state, &opened.id).text, "又被修改");
    assert_eq!(saved(&state, &opened.id).version, accepted.version);
    assert_eq!(fs::read_to_string(path).unwrap(), "又被修改");
}

#[test]
fn accepted_redecode_updates_the_baseline_and_encoding_without_writing_disk() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("gbk.txt");
    let bytes = codec::encode("中文测试 简体", "gbk", false).unwrap();
    fs::write(&path, &bytes).unwrap();
    let state = FileSessions::default();
    let (record, _) = storage::read_document(&path, Some("windows-1252")).unwrap();
    let old_version = record.version.clone();
    state.0.lock().unwrap().insert("doc".into(), record);
    assert_ne!(saved(&state, "doc").text, "中文测试 简体");
    let accepted = redecode(&state, "doc", "gbk").unwrap();
    assert_eq!(saved(&state, "doc").text, "中文测试 简体");
    assert_eq!(accepted.version, old_version); // Same bytes, a different decoder.
    assert!(read_saved(&state, "doc", &old_version, "windows-1252").is_err());
    assert!(redecode(&state, "doc", "unknown").is_err());
    assert_eq!(saved(&state, "doc").text, "中文测试 简体");
    assert_eq!(saved(&state, "doc").encoding, "gbk");
    assert_eq!(fs::read(path).unwrap(), bytes);
}

#[test]
fn release_drops_the_baseline_and_pending_preview_even_when_remembering_and_reopen_reads_current_disk(
) {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("file.txt");
    fs::write(&path, "关闭前基准").unwrap();
    let path = path.canonicalize().unwrap();
    let state = FileSessions::default();
    let disk = DiskState::default();
    let opened = open_known_path(&state, &path).unwrap();
    let weak = Arc::downgrade(&state.0.lock().unwrap()[&opened.id].saved_text);
    fs::write(&path, "关闭后磁盘内容").unwrap();
    let preview = read_preview(&state, &disk, &opened.id).unwrap();
    let preview_weak = Arc::downgrade(
        &disk.0.lock().unwrap().previews[&opened.id]
            .loaded
            .saved_text,
    );
    release(&state, &disk, &opened.id, true).unwrap();
    assert!(weak.upgrade().is_none());
    assert!(preview_weak.upgrade().is_none());
    assert!(read_saved(&state, &opened.id, &opened.version, &opened.encoding).is_err());
    assert!(accept_preview(&state, &disk, &opened.id, &preview.ticket).is_err());
    assert_eq!(state.1.lock().unwrap().front().unwrap().1, path);
    let reopened = open_known_path(&state, &path).unwrap();
    assert_ne!(reopened.id, opened.id);
    assert_eq!(saved(&state, &reopened.id).text, "关闭后磁盘内容");
    release(&state, &disk, &reopened.id, false).unwrap();
    assert_eq!(state.1.lock().unwrap().len(), 1);
}

#[test]
fn restored_files_keep_the_accepted_startup_text_after_later_external_changes() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("file.txt");
    fs::write(&path, "启动读取正文").unwrap();
    let config = folder.path().join("session.json");
    fs::write(
        &config,
        serde_json::to_vec(&StoredSession {
            view: None,
            tab_ids: vec![],
            version: 1,
            active_index: 0,
            items: vec![StoredTab::File {
                path: path.clone(),
                name: "file.txt".into(),
                pinned: false,
            }],
        })
        .unwrap(),
    )
    .unwrap();
    let state = FileSessions::default();
    restore(&state, &mut SessionStore::load(config)).unwrap();
    let id = state.0.lock().unwrap().keys().next().unwrap().clone();
    fs::write(path, "启动后外部改写").unwrap();
    assert_eq!(saved(&state, &id).text, "启动读取正文");
}
