use super::{
    defaults,
    models::{LibraryLoadRequest, LibraryResponse, LibrarySaveRequest, StoredPlugin},
    pinning::{self, LibraryPinningRequest, PinningAction},
    ScriptLibrary,
};
use serde_json::json;
use std::{fs, path::PathBuf};

struct Fixture {
    root: tempfile::TempDir,
    manifest: PathBuf,
    preference: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        Self {
            manifest: root.path().join("data/script-plugins.json"),
            preference: root.path().join("config/selected-script.json"),
            root,
        }
    }

    fn library(&self) -> ScriptLibrary {
        ScriptLibrary::new(self.manifest.clone(), self.preference.clone())
    }

    fn bytes(&self) -> Vec<u8> {
        fs::read(&self.manifest).unwrap()
    }

    fn disk_plugins(&self) -> Vec<StoredPlugin> {
        serde_json::from_slice(&self.bytes()).unwrap()
    }
}

fn load(library: &ScriptLibrary) -> LibraryResponse {
    library
        .load(LibraryLoadRequest {
            locale: "en".into(),
        })
        .unwrap()
}

fn save_request(snapshot: &LibraryResponse, selected_id: &str) -> LibrarySaveRequest {
    LibrarySaveRequest {
        version: snapshot.version.clone(),
        plugins: snapshot.plugins.iter().map(|p| p.plugin.clone()).collect(),
        selected_id: selected_id.into(),
        locale: "en".into(),
    }
}

fn action(
    library: &ScriptLibrary,
    snapshot: &LibraryResponse,
    id: &str,
    action: PinningAction,
) -> LibraryResponse {
    library
        .change_pinning(LibraryPinningRequest {
            version: snapshot.version.clone(),
            id: id.into(),
            locale: "en".into(),
            action,
        })
        .unwrap()
}

fn plugin<'a>(snapshot: &'a LibraryResponse, id: &str) -> &'a StoredPlugin {
    &snapshot
        .plugins
        .iter()
        .find(|p| p.plugin.id == id)
        .unwrap()
        .plugin
}

fn pinned(snapshot: &LibraryResponse) -> Vec<&StoredPlugin> {
    snapshot
        .plugins
        .iter()
        .filter(|p| p.plugin.is_pinned)
        .map(|p| &p.plugin)
        .collect()
}

fn user(id: &str) -> StoredPlugin {
    let mut plugin = defaults::plugins("en").unwrap().remove(0);
    plugin.id = id.into();
    plugin.source = format!("// 原样保留 {id}\r\nfunction run(ctx) {{ return ctx.text; }}");
    plugin.updated_at = 123.25;
    plugin
}

#[test]
fn pinning_up_to_five_keeps_old_pins_and_a_sixth_replaces_the_oldest_on_disk() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    assert_eq!(pinned(&initial).len(), 4);
    let source = plugin(&initial, defaults::DRAFT_ID).source.clone();
    let pinned_draft = action(
        &library,
        &initial,
        defaults::DRAFT_ID,
        PinningAction::Pin { value: true },
    );
    assert_eq!(pinned(&pinned_draft).len(), 5);
    let draft = plugin(&pinned_draft, defaults::DRAFT_ID);
    assert!(draft.is_pinned && draft.pinned_at.unwrap() > 123.0);
    assert_eq!(draft.shortcut_slot, Some(5));
    assert_eq!(draft.source, source);
    assert_eq!(pinned_draft.selected_id, initial.selected_id);
    assert!(pinned_draft.warning.is_none());
    let sixth = action(
        &library,
        &pinned_draft,
        "builtin.remove-empty-lines",
        PinningAction::Pin { value: true },
    );
    assert_eq!(pinned(&sixth).len(), 5);
    assert!(plugin(&sixth, "builtin.remove-empty-lines").is_pinned);
    assert!(plugin(&sixth, defaults::DRAFT_ID).is_pinned);
    let disk = fixture.disk_plugins();
    assert_eq!(disk.iter().filter(|p| p.is_pinned).count(), 5);
}

#[test]
fn repeated_pin_does_not_reset_native_pin_date_or_update_date() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let first = action(
        &library,
        &initial,
        defaults::DRAFT_ID,
        PinningAction::Pin { value: true },
    );
    let again = action(
        &library,
        &first,
        defaults::DRAFT_ID,
        PinningAction::Pin { value: true },
    );
    assert_eq!(
        plugin(&first, defaults::DRAFT_ID).pinned_at,
        plugin(&again, defaults::DRAFT_ID).pinned_at
    );
    assert_eq!(
        plugin(&first, defaults::DRAFT_ID).updated_at,
        plugin(&again, defaults::DRAFT_ID).updated_at
    );
    assert_eq!(first.version, again.version);
}

#[test]
fn unpin_clears_number_and_date_and_ordinary_save_does_not_reintroduce_defaults() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let id = pinned(&initial)[0].id.clone();
    let cleared = action(&library, &initial, &id, PinningAction::Pin { value: false });
    let item = plugin(&cleared, &id);
    assert!(!item.is_pinned && item.pinned_at.is_none() && item.shortcut_slot.is_none());
    assert_eq!(pinned(&cleared).len(), 3);
    let saved = library
        .save(save_request(&cleared, &cleared.selected_id))
        .unwrap();
    assert_eq!(pinned(&saved).len(), 3);
    assert!(!plugin(&saved, &id).is_pinned);
    assert_eq!(
        fixture
            .disk_plugins()
            .iter()
            .filter(|p| p.is_pinned)
            .count(),
        3
    );
}

#[test]
fn clearing_a_shortcut_keeps_the_pin_and_date() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let id = pinned(&initial)[0].id.clone();
    let original_date = plugin(&initial, &id).pinned_at;
    let cleared = action(&library, &initial, &id, PinningAction::Slot { value: None });
    assert!(plugin(&cleared, &id).is_pinned);
    assert_eq!(plugin(&cleared, &id).pinned_at, original_date);
    assert_eq!(plugin(&cleared, &id).shortcut_slot, None);
    assert_eq!(pinned(&cleared).len(), 4);
}

#[test]
fn assigning_a_number_to_an_unpinned_script_auto_pins_it() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let assigned = action(
        &library,
        &initial,
        defaults::DRAFT_ID,
        PinningAction::Slot { value: Some(9) },
    );
    assert_eq!(pinned(&assigned).len(), 5);
    let draft = plugin(&assigned, defaults::DRAFT_ID);
    assert!(draft.is_pinned && draft.pinned_at.is_some());
    assert_eq!(draft.shortcut_slot, Some(9));
    let restarted = load(&fixture.library());
    assert_eq!(pinned(&restarted).len(), 5);
    assert!(plugin(&restarted, defaults::DRAFT_ID).is_pinned);
    assert_eq!(
        plugin(&restarted, defaults::DRAFT_ID).shortcut_slot,
        Some(9)
    );
}

#[test]
fn all_nine_numbers_are_legal_for_a_pin() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let mut snapshot = load(&library);
    for number in 1..=9 {
        snapshot = action(
            &library,
            &snapshot,
            defaults::DRAFT_ID,
            PinningAction::Slot {
                value: Some(number),
            },
        );
        assert_eq!(pinned(&snapshot).len(), 5);
        assert_eq!(
            plugin(&snapshot, defaults::DRAFT_ID).shortcut_slot,
            Some(number)
        );
    }
}

#[test]
fn invalid_number_and_unknown_id_leave_the_manifest_and_confirmed_state_unchanged() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let before = fixture.bytes();
    for (id, value) in [
        (defaults::DRAFT_ID, Some(0)),
        (defaults::DRAFT_ID, Some(10)),
        ("missing", Some(1)),
    ] {
        let error = library
            .change_pinning(LibraryPinningRequest {
                version: initial.version.clone(),
                id: id.into(),
                locale: "en".into(),
                action: PinningAction::Slot { value },
            })
            .unwrap_err();
        assert_eq!(error.code, "scriptLibraryInvalid");
        assert_eq!(fixture.bytes(), before);
    }
    let valid = action(
        &library,
        &initial,
        defaults::DRAFT_ID,
        PinningAction::Pin { value: true },
    );
    assert_eq!(pinned(&valid)[0].id, defaults::DRAFT_ID);
}

#[test]
fn ordinary_save_ignores_pin_changes_and_preserves_confirmed_builtin_date_and_number() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let id = "builtin.to-uppercase";
    let first = action(
        &library,
        &initial,
        id,
        PinningAction::Slot { value: Some(7) },
    );
    let mut request = save_request(&first, defaults::DRAFT_ID);
    for item in &mut request.plugins {
        item.is_pinned = true;
        item.pinned_at = Some(f64::NAN); // Even a forged in-process field is ignored.
        item.shortcut_slot = Some(9);
    }
    let target = request.plugins.iter_mut().find(|p| p.id == id).unwrap();
    target.updated_at = 456.75;
    target.is_enabled = false;
    target.source = "cannot alter built-in source".into();
    let saved = library.save(request).unwrap();
    let ids = |snapshot: &LibraryResponse| {
        pinned(snapshot)
            .iter()
            .map(|p| p.id.clone())
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(&saved), ids(&first));
    assert_eq!(plugin(&saved, id).pinned_at, plugin(&first, id).pinned_at);
    assert_eq!(plugin(&saved, id).shortcut_slot, Some(7));
    assert_eq!(plugin(&saved, id).updated_at, 456.75);
    assert!(!plugin(&saved, id).is_enabled);
    assert_eq!(plugin(&saved, id).source, plugin(&first, id).source);
}

#[test]
fn new_user_cannot_grant_itself_a_pin_via_the_source_save_protocol() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let original_pins: Vec<_> = pinned(&initial).iter().map(|p| p.id.clone()).collect();
    let mut forged = user("user.forged");
    forged.is_pinned = true;
    forged.pinned_at = Some(9_999_999_999.0);
    forged.shortcut_slot = Some(8);
    let source = forged.source.clone();
    let mut request = save_request(&initial, "user.forged");
    request.plugins.push(forged);
    let saved = library.save(request).unwrap();
    let added = plugin(&saved, "user.forged");
    assert!(!added.is_pinned && added.pinned_at.is_none() && added.shortcut_slot.is_none());
    assert_eq!(added.source, source);
    assert_eq!(
        pinned(&saved)
            .iter()
            .map(|p| p.id.clone())
            .collect::<Vec<_>>(),
        original_pins
    );
}

#[test]
fn source_selection_and_custom_metadata_survive_a_pinning_action_and_restart() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let mut copy = user("user.exact");
    copy.extra
        .insert("futureData".into(), json!({"value":"保留"}));
    let expected_source = copy.source.clone();
    let mut request = save_request(&initial, &copy.id);
    request.plugins.push(copy);
    let saved = library.save(request).unwrap();
    let pinned_copy = action(
        &library,
        &saved,
        "user.exact",
        PinningAction::Pin { value: true },
    );
    assert_eq!(pinned_copy.selected_id, "user.exact");
    let reloaded = load(&fixture.library());
    assert_eq!(reloaded.selected_id, "user.exact");
    assert_eq!(plugin(&reloaded, "user.exact").source, expected_source);
    assert_eq!(
        plugin(&reloaded, "user.exact").extra["futureData"],
        json!({"value":"保留"})
    );
    assert_eq!(pinned(&reloaded).len(), 5);
    assert!(plugin(&reloaded, "user.exact").is_pinned);
}

#[test]
fn stale_version_cannot_undo_a_preceding_pin_action() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let changed = action(
        &library,
        &initial,
        defaults::DRAFT_ID,
        PinningAction::Pin { value: true },
    );
    let before = fixture.bytes();
    assert_ne!(initial.version, changed.version);
    let error = library
        .change_pinning(LibraryPinningRequest {
            version: initial.version,
            id: defaults::DRAFT_ID.into(),
            locale: "en".into(),
            action: PinningAction::Pin { value: false },
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryChanged");
    assert_eq!(fixture.bytes(), before);
}

#[test]
fn external_byte_edit_blocks_even_a_noop_pin_and_preserves_external_bytes() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let id = pinned(&initial)[0].id.clone();
    fs::write(&fixture.manifest, b"[]").unwrap();
    let error = library
        .change_pinning(LibraryPinningRequest {
            version: initial.version,
            id,
            locale: "en".into(),
            action: PinningAction::Pin { value: true },
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryChanged");
    assert_eq!(fixture.bytes(), b"[]");
}

#[test]
fn same_bytes_replaced_file_cannot_receive_a_pinning_commit() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let before = fixture.bytes();
    let replacement = fixture.root.path().join("replacement.json");
    fs::write(&replacement, &before).unwrap();
    fs::rename(replacement, &fixture.manifest).unwrap();
    let error = library
        .change_pinning(LibraryPinningRequest {
            version: initial.version,
            id: defaults::DRAFT_ID.into(),
            locale: "en".into(),
            action: PinningAction::Pin { value: true },
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryChanged");
    assert_eq!(fixture.bytes(), before);
}

#[test]
fn selection_failure_reports_the_committed_pin_and_keeps_the_bad_preference_bytes() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let confirmed = library
        .save(save_request(&initial, defaults::DRAFT_ID))
        .unwrap();
    let bad = b"externally edited selection";
    fs::write(&fixture.preference, bad).unwrap();
    let partial = action(
        &library,
        &confirmed,
        defaults::DRAFT_ID,
        PinningAction::Pin { value: true },
    );
    assert_ne!(partial.version, confirmed.version);
    assert_eq!(partial.warning.unwrap().code, "scriptLibrarySelectionWrite");
    assert_eq!(partial.selected_id, defaults::DRAFT_ID);
    assert_eq!(fs::read(&fixture.preference).unwrap(), bad);
    let disk = fixture.disk_plugins();
    assert_eq!(disk.iter().filter(|p| p.is_pinned).count(), 5);
    assert!(
        disk.iter()
            .find(|p| p.id == defaults::DRAFT_ID)
            .unwrap()
            .is_pinned
    );
}

#[test]
fn missing_or_bad_library_cannot_be_pinned_without_a_confirmed_load() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let request = || LibraryPinningRequest {
        version: None,
        id: defaults::DRAFT_ID.into(),
        locale: "en".into(),
        action: PinningAction::Pin { value: true },
    };
    assert_eq!(
        library.change_pinning(request()).unwrap_err().code,
        "scriptLibraryUnavailable"
    );
    assert!(!fixture.manifest.exists());
    fs::create_dir_all(fixture.manifest.parent().unwrap()).unwrap();
    fs::write(&fixture.manifest, b"{invalid").unwrap();
    let failed = load(&library);
    assert!(!failed.writable);
    assert_eq!(
        library.change_pinning(request()).unwrap_err().code,
        "scriptLibraryUnavailable"
    );
    assert_eq!(fixture.bytes(), b"{invalid");
}

#[test]
fn unknown_locale_cannot_modify_the_saved_pin() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let before = fixture.bytes();
    let error = library
        .change_pinning(LibraryPinningRequest {
            version: initial.version,
            id: defaults::DRAFT_ID.into(),
            locale: "invalid".into(),
            action: PinningAction::Pin { value: true },
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryInvalid");
    assert_eq!(fixture.bytes(), before);
}

#[test]
fn pinning_request_rejects_client_grants_paths_timestamps_unknown_actions_and_bad_value_types() {
    let base =
        json!({"version":"v", "id":"x", "locale":"en", "action":{"type":"pin","value":true}});
    for field in ["isPro", "limit", "path", "pinnedAt"] {
        let mut request = base.clone();
        request[field] = json!(true);
        assert!(serde_json::from_value::<LibraryPinningRequest>(request).is_err());
    }
    for action in [
        json!({"type":"pin","value":true,"isPro":true}),
        json!({"type":"unknown","value":true}),
        json!({"type":"pin","value":1}),
        json!({"type":"slot","value":"1"}),
        json!({"type":"slot","value":1.5}),
        json!({"type":"slot","value":-1}),
        json!({"type":"slot","value":256}),
        json!({"type":"slot"}),
    ] {
        let mut request = base.clone();
        request["action"] = action;
        assert!(serde_json::from_value::<LibraryPinningRequest>(request).is_err());
    }
    let mut request = base;
    request["action"] = json!({"type":"slot","value":null});
    assert!(serde_json::from_value::<LibraryPinningRequest>(request).is_ok());
}

#[test]
fn only_the_main_window_can_issue_the_native_pinning_command() {
    assert!(pinning::main_window("main").is_ok());
    for label in ["", "settings", "preview", "MAIN"] {
        assert_eq!(
            pinning::main_window(label).unwrap_err().code,
            "scriptLibraryUnavailable"
        );
    }
}

#[test]
fn conflicting_slot_is_cleared_on_the_other_pin_without_unpinning_it() {
    let mut a = user("user.a");
    let mut b = user("user.b");
    a.is_pinned = true;
    a.pinned_at = Some(1.0);
    a.shortcut_slot = Some(3);
    b.is_pinned = true;
    b.pinned_at = Some(2.0);
    b.shortcut_slot = Some(4);
    let mut plugins = vec![a, b];
    pinning::apply(
        &mut plugins,
        "user.b",
        PinningAction::Slot { value: Some(3) },
    )
    .unwrap();
    assert!(plugins[0].is_pinned);
    assert_eq!(plugins[0].pinned_at, Some(1.0));
    assert_eq!(plugins[0].shortcut_slot, None);
    assert!(plugins[1].is_pinned);
    assert_eq!(plugins[1].pinned_at, Some(2.0));
    assert_eq!(plugins[1].shortcut_slot, Some(3));
}

#[test]
fn null_slot_on_an_unpinned_script_does_not_pin_or_update_it() {
    let mut plugins = vec![user("user.a")];
    let updated = plugins[0].updated_at;
    pinning::apply(&mut plugins, "user.a", PinningAction::Slot { value: None }).unwrap();
    assert!(!plugins[0].is_pinned);
    assert!(plugins[0].pinned_at.is_none() && plugins[0].shortcut_slot.is_none());
    assert_eq!(plugins[0].updated_at, updated);
}

#[cfg(unix)]
#[test]
fn readonly_manifest_cannot_be_changed_by_pinning() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let before = fixture.bytes();
    fs::set_permissions(&fixture.manifest, fs::Permissions::from_mode(0o400)).unwrap();
    let error = library
        .change_pinning(LibraryPinningRequest {
            version: initial.version,
            id: defaults::DRAFT_ID.into(),
            locale: "en".into(),
            action: PinningAction::Pin { value: true },
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryChanged");
    assert_eq!(fixture.bytes(), before);
    fs::set_permissions(&fixture.manifest, fs::Permissions::from_mode(0o600)).unwrap();
}

#[cfg(unix)]
#[test]
fn a_link_swapped_over_the_manifest_cannot_overwrite_its_target() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let target = fixture.root.path().join("outside.json");
    fs::write(&target, b"important outside bytes").unwrap();
    let held = fixture.root.path().join("held-original.json");
    fs::rename(&fixture.manifest, held).unwrap();
    symlink(&target, &fixture.manifest).unwrap();
    let error = library
        .change_pinning(LibraryPinningRequest {
            version: initial.version,
            id: defaults::DRAFT_ID.into(),
            locale: "en".into(),
            action: PinningAction::Pin { value: true },
        })
        .unwrap_err();
    assert_eq!(error.code, "scriptLibraryUnavailable");
    assert_eq!(fs::read(target).unwrap(), b"important outside bytes");
    assert!(fs::symlink_metadata(&fixture.manifest)
        .unwrap()
        .is_symlink());
}
