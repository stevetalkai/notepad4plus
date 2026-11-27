use super::{format, storage};
use crate::scripts::library::{
    LibraryLoadRequest, LibraryResponse, LibrarySaveRequest, ScriptLibrary,
};
use serde_json::json;
use std::{fs, time::SystemTime};

fn request(snapshot: &LibraryResponse) -> LibrarySaveRequest {
    LibrarySaveRequest {
        version: snapshot.version.clone(),
        plugins: snapshot
            .plugins
            .iter()
            .map(|plugin| plugin.plugin.clone())
            .collect(),
        selected_id: snapshot.selected_id.clone(),
        locale: "en".into(),
    }
}

fn loaded() -> (tempfile::TempDir, ScriptLibrary, LibraryResponse) {
    let root = tempfile::tempdir().unwrap();
    let state = ScriptLibrary::new(
        root.path().join("script-plugins.json"),
        root.path().join("selected-script.json"),
    );
    let snapshot = state
        .load(LibraryLoadRequest {
            locale: "en".into(),
        })
        .unwrap();
    (root, state, snapshot)
}

#[test]
fn confirmed_draft_snapshot_is_exportable_and_builtins_require_a_user_copy() {
    let (_root, state, snapshot) = loaded();
    let draft = &snapshot.plugins[0].plugin;
    let captured = state
        .export_snapshot(&draft.id, snapshot.version.as_deref(), "en")
        .unwrap();
    assert_eq!(captured.source, draft.source);
    let builtin = &snapshot.plugins[1].plugin;
    assert_eq!(
        state
            .export_snapshot(&builtin.id, snapshot.version.as_deref(), "en")
            .unwrap_err()
            .code,
        "scriptPackageUserOnly"
    );
    assert_eq!(
        state
            .export_snapshot("user.not-found", snapshot.version.as_deref(), "en")
            .unwrap_err()
            .code,
        "scriptLibraryUnavailable"
    );
}

#[test]
fn owned_snapshot_releases_lock_and_later_library_edit_does_not_change_this_export() {
    let (root, state, initial) = loaded();
    let mut save = request(&initial);
    save.plugins[0].source = "confirmed before dialog".into();
    let confirmed = state.save(save).unwrap();
    let captured = state
        .export_snapshot(&confirmed.selected_id, confirmed.version.as_deref(), "en")
        .unwrap();
    // A real later save must proceed: export has returned and no mutex remains held.
    let mut next = request(&confirmed);
    next.plugins[0].source = "saved while dialog would be open".into();
    let latest = state.save(next).unwrap();
    assert_ne!(latest.version, confirmed.version);
    let bytes = format::encode(&captured, SystemTime::UNIX_EPOCH).unwrap();
    let destination = root.path().join("captured.nppscript");
    storage::write_chosen(Some(&destination), &bytes).unwrap();
    assert_eq!(
        storage::read_chosen(Some(&destination))
            .unwrap()
            .unwrap()
            .source,
        "confirmed before dialog"
    );
    assert_eq!(
        latest.plugins[0].plugin.source,
        "saved while dialog would be open"
    );
}

#[test]
fn stale_or_missing_versions_and_external_file_bytes_prevent_snapshot_capture() {
    let (root, state, initial) = loaded();
    let id = initial.selected_id.clone();
    assert_eq!(
        state.export_snapshot(&id, None, "en").unwrap_err().code,
        "scriptLibraryChanged"
    );
    let mut save = request(&initial);
    save.plugins[0].source = "changed".into();
    let latest = state.save(save).unwrap();
    assert_eq!(
        state
            .export_snapshot(&id, initial.version.as_deref(), "en")
            .unwrap_err()
            .code,
        "scriptLibraryChanged"
    );
    let manifest = root.path().join("script-plugins.json");
    fs::write(&manifest, b"[]").unwrap();
    let error = state
        .export_snapshot(&id, latest.version.as_deref(), "en")
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryChanged");
    assert_eq!(fs::read(manifest).unwrap(), b"[]");
}

#[test]
fn same_byte_library_inode_replacement_is_not_treated_as_confirmed_export_source() {
    let (root, state, initial) = loaded();
    let manifest = root.path().join("script-plugins.json");
    let bytes = fs::read(&manifest).unwrap();
    let replacement = root.path().join("external.json");
    fs::write(&replacement, &bytes).unwrap();
    fs::rename(replacement, &manifest).unwrap();
    let error = state
        .export_snapshot(&initial.selected_id, initial.version.as_deref(), "en")
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryChanged");
    assert_eq!(fs::read(manifest).unwrap(), bytes);
}

#[test]
fn bad_manifest_fallback_draft_is_not_a_persisted_export_source() {
    let root = tempfile::tempdir().unwrap();
    let manifest = root.path().join("script-plugins.json");
    fs::write(&manifest, b"invalid original bytes").unwrap();
    let state = ScriptLibrary::new(manifest.clone(), root.path().join("selected-script.json"));
    let failed = state
        .load(LibraryLoadRequest {
            locale: "en".into(),
        })
        .unwrap();
    assert_eq!(
        state
            .export_snapshot(&failed.selected_id, failed.version.as_deref(), "en")
            .unwrap_err()
            .code,
        "scriptLibraryUnavailable"
    );
    assert_eq!(fs::read(manifest).unwrap(), b"invalid original bytes");
}

#[test]
fn native_requests_do_not_accept_client_source_path_or_pro_flag() {
    assert!(serde_json::from_value::<super::ScriptPackageExportRequest>(
        json!({"id":"user.test","version":"v","locale":"en","source":"arbitrary source"})
    )
    .is_err());
    assert!(serde_json::from_value::<super::ScriptPackageExportRequest>(
        json!({"id":"user.test","version":"v","locale":"en","path":"/outside"})
    )
    .is_err());
    assert!(serde_json::from_value::<super::ScriptPackagePickRequest>(
        json!({"locale":"en","isPro":true})
    )
    .is_err());
    assert!(super::main_window("main").is_ok());
    assert_eq!(
        super::main_window("secondary").unwrap_err().code,
        "scriptPackageUnavailable"
    );
}

#[cfg(unix)]
#[test]
fn export_refuses_a_readonly_library_even_when_bytes_are_unchanged() {
    use std::os::unix::fs::PermissionsExt;
    let (root, state, initial) = loaded();
    let manifest = root.path().join("script-plugins.json");
    fs::set_permissions(&manifest, fs::Permissions::from_mode(0o400)).unwrap();
    let error = state
        .export_snapshot(&initial.selected_id, initial.version.as_deref(), "en")
        .unwrap_err();
    assert!(matches!(
        error.code,
        "scriptLibraryUnavailable" | "scriptLibraryChanged"
    ));
    fs::set_permissions(manifest, fs::Permissions::from_mode(0o600)).unwrap();
}

#[test]
fn disabled_user_copy_still_exports_only_its_confirmed_source_and_metadata() {
    let (root, state, initial) = loaded();
    let mut plugin =
        super::format_tests::user("// 已保存副本\r\nfunction run(ctx) { return ctx.text; }\r\n");
    plugin.is_enabled = false;
    let mut save = request(&initial);
    save.plugins.push(plugin.clone());
    save.selected_id = plugin.id.clone();
    let saved = state.save(save).unwrap();
    let captured = state
        .export_snapshot(&plugin.id, saved.version.as_deref(), "en")
        .unwrap();
    assert!(!captured.is_enabled);
    let bytes = format::encode(&captured, SystemTime::UNIX_EPOCH).unwrap();
    let path = root.path().join("user-copy.nppscript");
    storage::write_chosen(Some(&path), &bytes).unwrap();
    let read = storage::read_chosen(Some(&path)).unwrap().unwrap();
    assert_eq!(read.source, plugin.source);
    assert_eq!(read.name, plugin.name);
    assert_eq!(read.summary, plugin.summary);
    assert_eq!(read.category_raw_value, "lineOps");
}
