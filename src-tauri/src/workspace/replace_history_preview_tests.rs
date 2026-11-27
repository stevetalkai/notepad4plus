use super::read_history_file;
use crate::{files::opened, workspace::replace_backup_models::RestoreFileState};
use std::{fs, sync::atomic::AtomicBool};

use crate::workspace::replace_restore_test_support as support;
use support::Fixture;

fn reloaded(mut f: Fixture) -> Fixture {
    let id = f.run.record.id.clone();
    drop(f.run);
    f.run = f
        .store
        .load_run(&f.scope, &id, &AtomicBool::new(false))
        .unwrap();
    f
}

#[test]
fn loaded_history_compares_original_bom_utf16_and_newlines_with_replaced_utf8() {
    let entries: &[(&str, &[u8], &str)] = &[
        (
            "bom.txt",
            b"\xef\xbb\xbfhit\r\nnext\rfinal\n",
            "hit\r\nnext\rfinal\n",
        ),
        (
            "le.txt",
            &[0xff, 0xfe, b'h', 0, b'i', 0, b't', 0, 13, 0, 10, 0],
            "hit\r\n",
        ),
        (
            "be.txt",
            &[0xfe, 0xff, 0, b'h', 0, b'i', 0, b't', 0, 10],
            "hit\n",
        ),
    ];
    let sources: Vec<_> = entries.iter().map(|(name, raw, _)| (*name, *raw)).collect();
    let f = reloaded(Fixture::new(&sources));
    let before = serde_json::to_value(&f.run.record).unwrap();
    for (index, (name, raw, decoded)) in entries.iter().enumerate() {
        let preview = read_history_file(
            &f.scope,
            &f.run,
            &f.run.record.files[index].id,
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(preview.workspace_id, f.scope.workspace_id);
        assert_eq!(preview.run_id, f.run.record.id);
        assert_eq!(preview.file_id, f.run.record.files[index].id);
        assert_eq!(preview.name, *name);
        assert_eq!(preview.relative_path, *name);
        assert_eq!(preview.backup_text, *decoded);
        assert_eq!(preview.current_text, "done");
        assert_eq!(fs::read(f.backup(index)).unwrap(), *raw);
        assert_eq!(fs::read(f.path(name)).unwrap(), b"done");
        let json = serde_json::to_string(&preview).unwrap();
        assert!(!json.contains("sha256") && !json.contains("rootNativePath"));
    }
    assert_eq!(serde_json::to_value(&f.run.record).unwrap(), before);
}

#[test]
fn later_edited_current_file_can_be_compared_without_authorizing_restore_or_old_save() {
    let f = reloaded(Fixture::new(&[("one.txt", b"\xef\xbb\xbfhit\r\n")]));
    let doc = opened::register_bytes(&f.files, f.path("one.txt"), b"done").unwrap();
    let before = serde_json::to_value(&f.run.record).unwrap();
    fs::write(f.path("one.txt"), b"\xef\xbb\xbfmy later edit\r\n").unwrap();
    let preview = read_history_file(
        &f.scope,
        &f.run,
        &f.run.record.files[0].id,
        &AtomicBool::new(false),
    )
    .unwrap();
    assert_eq!(preview.backup_text, "hit\r\n");
    assert_eq!(preview.current_text, "my later edit\r\n");
    assert_eq!(serde_json::to_value(&f.run.record).unwrap(), before);
    assert_eq!(f.saved_request(&doc).unwrap_err().code, "externalChange");
    assert_eq!(
        fs::read(f.path("one.txt")).unwrap(),
        b"\xef\xbb\xbfmy later edit\r\n"
    );
}

#[test]
fn wrong_workspace_root_cannot_compare_foreign_current_file_with_loaded_backup() {
    let a = reloaded(Fixture::new(&[("one.txt", b"hit a")]));
    let b = reloaded(Fixture::new(&[("one.txt", b"hit b")]));
    let error = read_history_file(
        &b.scope,
        &a.run,
        &a.run.record.files[0].id,
        &AtomicBool::new(false),
    )
    .unwrap_err();
    assert_eq!(error.code, "workspaceReplaceHistoryRoot");
    assert_eq!(fs::read(a.path("one.txt")).unwrap(), b"done");
    assert_eq!(fs::read(b.path("one.txt")).unwrap(), b"done");
}

#[test]
fn only_known_file_ids_from_this_run_can_select_a_backup() {
    let a = reloaded(Fixture::new(&[("one.txt", b"hit a")]));
    let b = reloaded(Fixture::new(&[("one.txt", b"hit b")]));
    let foreign_ids = [
        b.run.record.files[0].id.clone(),
        uuid::Uuid::new_v4().to_string(),
        "../one.txt".into(),
    ];
    for foreign_id in &foreign_ids {
        let error =
            read_history_file(&a.scope, &a.run, foreign_id, &AtomicBool::new(false)).unwrap_err();
        assert_eq!(error.code, "workspaceReplaceBackupCorrupt");
    }
    assert_eq!(a.run.record.files[0].restore_state, RestoreFileState::None);
    assert_eq!(fs::read(a.path("one.txt")).unwrap(), b"done");
}

#[test]
fn corrupt_or_same_bytes_replaced_backup_cannot_be_displayed_as_original() {
    for new_identity in [false, true] {
        let f = reloaded(Fixture::new(&[("one.txt", b"hit")]));
        let backup = f.backup(0);
        if new_identity {
            fs::rename(&backup, f.run.directory.join("old.bin")).unwrap();
            fs::write(&backup, b"hit").unwrap();
        } else {
            fs::write(&backup, b"bad").unwrap();
        }
        let error = read_history_file(
            &f.scope,
            &f.run,
            &f.run.record.files[0].id,
            &AtomicBool::new(false),
        )
        .unwrap_err();
        assert_eq!(
            error.code,
            if new_identity {
                "workspaceChanged"
            } else {
                "workspaceReplaceBackupCorrupt"
            }
        );
        assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"done");
    }
}

#[cfg(unix)]
#[test]
fn current_symbolic_link_cannot_read_an_outside_file() {
    use std::os::unix::fs::symlink;
    let f = reloaded(Fixture::new(&[("one.txt", b"hit")]));
    let outside = f.owner.path().join("private.txt");
    fs::write(&outside, b"outside private text").unwrap();
    fs::rename(f.path("one.txt"), f.path("old.txt")).unwrap();
    symlink(&outside, f.path("one.txt")).unwrap();
    let error = read_history_file(
        &f.scope,
        &f.run,
        &f.run.record.files[0].id,
        &AtomicBool::new(false),
    )
    .unwrap_err();
    assert_eq!(error.code, "workspaceLink");
    assert_eq!(fs::read(&outside).unwrap(), b"outside private text");
    assert_eq!(f.run.record.files[0].restore_state, RestoreFileState::None);
}

#[test]
fn cancelled_comparison_returns_no_content_and_does_not_change_restore_state() {
    let f = reloaded(Fixture::new(&[("one.txt", b"hit")]));
    let error = read_history_file(
        &f.scope,
        &f.run,
        &f.run.record.files[0].id,
        &AtomicBool::new(true),
    )
    .unwrap_err();
    assert_eq!(error.code, "workspaceSearchCancelled");
    assert_eq!(f.run.record.files[0].restore_state, RestoreFileState::None);
    assert_eq!(fs::read(f.path("one.txt")).unwrap(), b"done");
}

#[test]
fn full_64_mib_current_text_is_comparable_and_growth_above_limit_is_rejected() {
    // One large fixture covers both limits. The original backup remains small.
    let output = vec![b'x'; crate::files::MAX_FILE_BYTES as usize];
    let f = reloaded(Fixture::with_output(&[("one.txt", b"hit")], &output));
    drop(output);
    let preview = read_history_file(
        &f.scope,
        &f.run,
        &f.run.record.files[0].id,
        &AtomicBool::new(false),
    )
    .unwrap();
    assert_eq!(preview.backup_text, "hit");
    assert_eq!(
        preview.current_text.len() as u64,
        crate::files::MAX_FILE_BYTES
    );
    assert!(preview.current_text.bytes().all(|byte| byte == b'x'));
    drop(preview);
    fs::OpenOptions::new()
        .write(true)
        .open(f.path("one.txt"))
        .unwrap()
        .set_len(crate::files::MAX_FILE_BYTES + 1)
        .unwrap();
    let error = read_history_file(
        &f.scope,
        &f.run,
        &f.run.record.files[0].id,
        &AtomicBool::new(false),
    )
    .unwrap_err();
    assert_eq!(error.code, "tooLarge");
    assert_eq!(
        fs::metadata(f.path("one.txt")).unwrap().len(),
        crate::files::MAX_FILE_BYTES + 1
    );
    assert_eq!(f.run.record.files[0].restore_state, RestoreFileState::None);
    assert_eq!(fs::read(f.backup(0)).unwrap(), b"hit");
}
