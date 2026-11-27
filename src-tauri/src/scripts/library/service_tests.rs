use super::{
    defaults,
    models::{
        LibraryLoadRequest, LibraryResponse, LibrarySaveRequest, PluginCategory, PluginKind,
        StoredPlugin,
    },
    storage::MAX_LIBRARY_BYTES,
    ScriptLibrary,
};
use serde_json::json;
use std::{collections::BTreeMap, fs, path::PathBuf};

struct Fixture {
    _root: tempfile::TempDir,
    manifest: PathBuf,
    preference: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let manifest = root.path().join("data").join("script-plugins.json");
        let preference = root.path().join("config").join("selected-script.json");
        Self {
            _root: root,
            manifest,
            preference,
        }
    }
    fn library(&self) -> ScriptLibrary {
        ScriptLibrary::new(self.manifest.clone(), self.preference.clone())
    }
    fn put_manifest(&self, bytes: &[u8]) {
        fs::create_dir_all(self.manifest.parent().unwrap()).unwrap();
        fs::write(&self.manifest, bytes).unwrap();
    }
    fn put_preference(&self, bytes: &[u8]) {
        fs::create_dir_all(self.preference.parent().unwrap()).unwrap();
        fs::write(&self.preference, bytes).unwrap();
    }
}

fn load(library: &ScriptLibrary) -> LibraryResponse {
    library
        .load(LibraryLoadRequest {
            locale: "en".into(),
        })
        .unwrap()
}

fn request(snapshot: &LibraryResponse, selected: &str) -> LibrarySaveRequest {
    LibrarySaveRequest {
        version: snapshot.version.clone(),
        plugins: snapshot
            .plugins
            .iter()
            .map(|plugin| plugin.plugin.clone())
            .collect(),
        selected_id: selected.into(),
        locale: "en".into(),
    }
}

fn copy(id: &str, source: &str) -> StoredPlugin {
    StoredPlugin {
        id: id.into(),
        name: "My script".into(),
        summary: "Saved by the user".into(),
        source: source.into(),
        is_enabled: true,
        kind: PluginKind::User,
        category: PluginCategory::Extract,
        updated_at: 812_345_678.25,
        is_pinned: false,
        pinned_at: None,
        shortcut_slot: None,
        extra: BTreeMap::new(),
    }
}

#[test]
fn new_library_persists_main_array_and_restarts_with_exact_source_selection_and_date() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    assert_eq!(initial.plugins.len(), 47);
    assert_eq!(initial.selected_id, defaults::DRAFT_ID);
    assert!(initial.writable && initial.warning.is_none() && initial.version.is_some());
    assert!(!fixture.preference.exists());
    let source = "// 用户自定义\r\nfunction run(ctx) { return ctx.text; }\r\n".repeat(1000);
    assert!(source.len() > 24_000);
    let mut save = request(&initial, "user.script.saved");
    save.plugins.push(copy("user.script.saved", &source));
    let saved = library.save(save).unwrap();
    assert_eq!(saved.selected_id, "user.script.saved");
    let raw: serde_json::Value =
        serde_json::from_slice(&fs::read(&fixture.manifest).unwrap()).unwrap();
    assert!(raw.is_array());
    let item = raw
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == "user.script.saved")
        .unwrap();
    assert_eq!(item["updatedAt"], json!(812_345_678.25));
    assert_eq!(item["source"], source);
    assert!(item.get("nameKey").is_none() && item.get("editable").is_none());
    let restarted = load(&fixture.library());
    assert_eq!(restarted.selected_id, "user.script.saved");
    assert_eq!(
        restarted
            .plugins
            .iter()
            .find(|plugin| plugin.plugin.id == "user.script.saved")
            .unwrap()
            .plugin
            .source,
        source
    );
}

#[test]
fn bad_manifest_is_preserved_and_only_draft_is_available_until_explicit_retry() {
    let fixture = Fixture::new();
    let bad = b"[{\"id\":\"important\",\"source\":\"keep me\"}]";
    fixture.put_manifest(bad);
    let library = fixture.library();
    let failed = load(&library);
    assert_eq!(failed.plugins.len(), 1);
    assert_eq!(failed.selected_id, defaults::DRAFT_ID);
    assert!(!failed.writable && failed.version.is_none());
    assert_eq!(failed.warning.unwrap().code, "scriptLibraryInvalid");
    assert_eq!(fs::read(&fixture.manifest).unwrap(), bad);
    let draft_snapshot = load(&library);
    assert_eq!(
        library
            .save(request(&draft_snapshot, defaults::DRAFT_ID))
            .unwrap_err()
            .code,
        "scriptLibraryUnavailable"
    );
    assert_eq!(fs::read(&fixture.manifest).unwrap(), bad);
    fixture.put_manifest(
        &serde_json::to_vec(&vec![copy("user.repaired", "repaired source")]).unwrap(),
    );
    let retried = load(&library);
    assert!(retried.warning.is_none() && retried.writable);
    assert!(retried
        .plugins
        .iter()
        .any(|plugin| plugin.plugin.id == "user.repaired"));
}

#[test]
fn malformed_json_never_becomes_default_library_on_disk() {
    let fixture = Fixture::new();
    let original = b"{not valid JSON\0keep bytes";
    fixture.put_manifest(original);
    let response = load(&fixture.library());
    assert!(!response.writable);
    assert_eq!(response.plugins.len(), 1);
    assert_eq!(fs::read(&fixture.manifest).unwrap(), original);
}

#[test]
fn external_byte_edit_rejects_save_and_does_not_create_submitted_copy() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let external = b"[]";
    fixture.put_manifest(external);
    let mut save = request(&initial, "user.new");
    save.plugins.push(copy("user.new", "not committed"));
    assert_eq!(library.save(save).unwrap_err().code, "scriptLibraryChanged");
    assert_eq!(fs::read(&fixture.manifest).unwrap(), external);
    assert!(!fixture.preference.exists());
    let retried = load(&library);
    assert!(!retried
        .plugins
        .iter()
        .any(|plugin| plugin.plugin.id == "user.new"));
}

#[test]
fn same_bytes_external_file_replacement_still_rejects_identity_change() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let original = fs::read(&fixture.manifest).unwrap();
    let replacement = fixture.manifest.with_extension("external");
    fs::write(&replacement, &original).unwrap();
    fs::rename(&replacement, &fixture.manifest).unwrap();
    assert_eq!(
        library
            .save(request(&initial, defaults::DRAFT_ID))
            .unwrap_err()
            .code,
        "scriptLibraryChanged"
    );
    assert_eq!(fs::read(&fixture.manifest).unwrap(), original);
}

#[test]
fn stale_client_version_cannot_erase_a_preceding_saved_source() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let mut first = request(&initial, defaults::DRAFT_ID);
    first.plugins[0].source = "first saved source".into();
    let saved = library.save(first).unwrap();
    assert_ne!(saved.version, initial.version);
    let mut stale = request(&initial, defaults::DRAFT_ID);
    stale.plugins[0].source = "stale source".into();
    assert_eq!(
        library.save(stale).unwrap_err().code,
        "scriptLibraryChanged"
    );
    assert_eq!(
        load(&fixture.library()).plugins[0].plugin.source,
        "first saved source"
    );
}

#[test]
fn source_updates_serialize_using_each_returned_version() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let mut snapshot = load(&library);
    for source in ["first", "second", "third"] {
        let mut save = request(&snapshot, defaults::DRAFT_ID);
        save.plugins[0].source = source.into();
        snapshot = library.save(save).unwrap();
        assert!(snapshot.warning.is_none());
    }
    assert_eq!(load(&fixture.library()).plugins[0].plugin.source, "third");
}

#[test]
fn builtin_text_cannot_be_changed_by_submitted_library_and_labels_follow_ui_locale() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let original = initial.plugins[1].plugin.source.clone();
    let id = initial.plugins[1].plugin.id.clone();
    let mut save = request(&initial, &id);
    save.locale = "ja".into();
    save.plugins[1].source = "return 'unsafe altered built-in';".into();
    save.plugins[1].name = "wrong name".into();
    save.plugins[1].is_enabled = false;
    let saved = library.save(save).unwrap();
    assert_eq!(saved.plugins[1].plugin.source, original);
    assert_eq!(
        saved.plugins[1].plugin.name,
        defaults::plugins("ja").unwrap()[1].name
    );
    assert!(!saved.plugins[1].plugin.is_enabled);
    assert_eq!(saved.selected_id, id);
}

#[test]
fn selection_failure_returns_committed_copy_new_version_and_old_selection_without_overwriting_bad_preference(
) {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let confirmed = library.save(request(&initial, defaults::DRAFT_ID)).unwrap();
    let bad_preference = b"externally changed preference";
    fixture.put_preference(bad_preference);
    let mut save = request(&confirmed, "user.copy.once");
    save.plugins.push(copy(
        "user.copy.once",
        "persisted despite selection failure",
    ));
    let partial = library.save(save).unwrap();
    assert_eq!(
        partial.warning.as_ref().unwrap().code,
        "scriptLibrarySelectionWrite"
    );
    assert_ne!(partial.version, confirmed.version);
    assert_eq!(partial.selected_id, defaults::DRAFT_ID);
    assert!(partial
        .plugins
        .iter()
        .any(|plugin| plugin.plugin.id == "user.copy.once"));
    assert_eq!(fs::read(&fixture.preference).unwrap(), bad_preference);
    let repeated = library.save(request(&partial, "user.copy.once")).unwrap();
    assert_eq!(
        repeated.warning.unwrap().code,
        "scriptLibrarySelectionWrite"
    );
    let raw: Vec<StoredPlugin> =
        serde_json::from_slice(&fs::read(&fixture.manifest).unwrap()).unwrap();
    assert_eq!(
        raw.iter()
            .filter(|plugin| plugin.id == "user.copy.once")
            .count(),
        1
    );
    assert_eq!(fs::read(&fixture.preference).unwrap(), bad_preference);
    fixture.put_preference(&serde_json::to_vec(&json!({"selectedId":defaults::DRAFT_ID})).unwrap());
    let refreshed = load(&library);
    let selected = library.save(request(&refreshed, "user.copy.once")).unwrap();
    assert!(selected.warning.is_none());
    assert_eq!(load(&fixture.library()).selected_id, "user.copy.once");
}

#[test]
fn invalid_preference_load_keeps_real_library_and_preserves_preference_after_source_save() {
    let fixture = Fixture::new();
    fixture.put_preference(b"{\"selectedId\":7}");
    let library = fixture.library();
    let initial = load(&library);
    assert_eq!(initial.plugins.len(), 47);
    assert_eq!(
        initial.warning.as_ref().unwrap().code,
        "scriptLibrarySelectionRead"
    );
    let mut save = request(&initial, defaults::DRAFT_ID);
    save.plugins[0].source = "source was saved".into();
    let partial = library.save(save).unwrap();
    assert_eq!(partial.warning.unwrap().code, "scriptLibrarySelectionWrite");
    assert_eq!(
        fs::read(&fixture.preference).unwrap(),
        b"{\"selectedId\":7}"
    );
    assert_eq!(
        load(&fixture.library()).plugins[0].plugin.source,
        "source was saved"
    );
}

#[test]
fn selected_id_must_exist_before_primary_manifest_is_changed() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let bytes = fs::read(&fixture.manifest).unwrap();
    let mut save = request(&initial, "user.missing");
    save.plugins[0].source = "not saved".into();
    assert_eq!(library.save(save).unwrap_err().code, "scriptLibraryInvalid");
    assert_eq!(fs::read(&fixture.manifest).unwrap(), bytes);
}

#[test]
fn selection_load_uses_foundation_edge_whitespace_and_missing_ids_fall_back_to_draft() {
    let fixture = Fixture::new();
    fixture.put_manifest(&serde_json::to_vec(&vec![copy("user.chosen", "text")]).unwrap());
    fixture.put_preference(
        &serde_json::to_vec(&json!({"selectedId":"\u{85}\u{200b}user.chosen\u{200b}"})).unwrap(),
    );
    assert_eq!(load(&fixture.library()).selected_id, "user.chosen");
    fixture
        .put_preference(&serde_json::to_vec(&json!({"selectedId":"\u{feff}user.chosen"})).unwrap());
    assert_eq!(load(&fixture.library()).selected_id, defaults::DRAFT_ID);
}

#[test]
fn unknown_user_fields_survive_a_client_that_only_sends_standard_main_fields() {
    let fixture = Fixture::new();
    let mut plugin = copy("user.future", "original future script");
    plugin.extra.insert(
        "customFutureField".into(),
        json!({"name":"用户的内容", "count":2}),
    );
    fixture.put_manifest(&serde_json::to_vec(&vec![plugin]).unwrap());
    let library = fixture.library();
    let initial = load(&library);
    let mut save = request(&initial, "user.future");
    let supplied = save
        .plugins
        .iter_mut()
        .find(|plugin| plugin.id == "user.future")
        .unwrap();
    supplied.extra.clear();
    supplied.source = "updated standard source".into();
    library.save(save).unwrap();
    let reloaded = load(&fixture.library());
    let saved = &reloaded
        .plugins
        .iter()
        .find(|plugin| plugin.plugin.id == "user.future")
        .unwrap()
        .plugin;
    assert_eq!(saved.source, "updated standard source");
    assert_eq!(
        saved.extra["customFutureField"],
        json!({"name":"用户的内容", "count":2})
    );
}

#[test]
fn oversized_disk_manifest_is_not_read_or_replaced() {
    let fixture = Fixture::new();
    fixture.put_manifest(b"keep");
    let file = fs::OpenOptions::new()
        .write(true)
        .open(&fixture.manifest)
        .unwrap();
    file.set_len(MAX_LIBRARY_BYTES + 1).unwrap();
    drop(file);
    let response = load(&fixture.library());
    assert_eq!(response.warning.unwrap().code, "scriptLibraryTooLarge");
    assert!(!response.writable);
    assert_eq!(
        fs::metadata(&fixture.manifest).unwrap().len(),
        MAX_LIBRARY_BYTES + 1
    );
}

#[test]
fn unsupported_locale_and_client_pro_field_do_not_grant_write_access() {
    let fixture = Fixture::new();
    let library = fixture.library();
    assert_eq!(
        library
            .load(LibraryLoadRequest {
                locale: "invalid".into()
            })
            .unwrap_err()
            .code,
        "scriptLibraryInvalid"
    );
    assert!(!fixture.manifest.exists());
    assert!(
        serde_json::from_value::<LibraryLoadRequest>(json!({"locale":"en","isPro":true})).is_err()
    );
    let initial = load(&library);
    let mut request_json = serde_json::to_value(json!({
        "locale":"en", "version":initial.version, "plugins":[], "selectedId":defaults::DRAFT_ID,
    }))
    .unwrap();
    request_json["isPro"] = json!(true);
    assert!(serde_json::from_value::<LibrarySaveRequest>(request_json).is_err());
}

#[test]
fn default_state_can_be_configured_once_without_client_storage_paths() {
    let fixture = Fixture::new();
    let state = ScriptLibrary::default();
    let unconfigured = load(&state);
    assert!(!unconfigured.writable);
    assert_eq!(
        unconfigured.warning.unwrap().code,
        "scriptLibraryUnavailable"
    );
    state
        .configure(fixture.manifest.clone(), fixture.preference.clone())
        .unwrap();
    assert!(load(&state).writable);
    assert_eq!(
        state
            .configure(fixture.manifest, fixture.preference)
            .unwrap_err()
            .code,
        "scriptLibraryUnavailable"
    );
}

#[cfg(unix)]
#[test]
fn primary_readonly_failure_leaves_saved_source_and_selection_unchanged() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let before = fs::read(&fixture.manifest).unwrap();
    fs::set_permissions(&fixture.manifest, fs::Permissions::from_mode(0o400)).unwrap();
    let mut save = request(&initial, defaults::DRAFT_ID);
    save.plugins[0].source = "unsaved proposal".into();
    assert_eq!(library.save(save).unwrap_err().code, "scriptLibraryChanged");
    assert_eq!(fs::read(&fixture.manifest).unwrap(), before);
    assert!(!fixture.preference.exists());
    let reloaded = load(&library);
    assert!(!reloaded.writable);
    assert_eq!(
        reloaded.plugins[0].plugin.source,
        initial.plugins[0].plugin.source
    );
    fs::set_permissions(&fixture.manifest, fs::Permissions::from_mode(0o600)).unwrap();
}

#[cfg(unix)]
#[test]
fn symlink_manifest_is_preserved_and_cannot_modify_the_link_target() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new();
    let target = fixture._root.path().join("outside.json");
    fs::write(&target, b"valuable outside contents").unwrap();
    fs::create_dir_all(fixture.manifest.parent().unwrap()).unwrap();
    symlink(&target, &fixture.manifest).unwrap();
    let library = fixture.library();
    let response = load(&library);
    assert!(!response.writable);
    assert_eq!(response.warning.unwrap().code, "scriptLibraryUnavailable");
    assert!(fs::symlink_metadata(&fixture.manifest)
        .unwrap()
        .is_symlink());
    assert_eq!(fs::read(target).unwrap(), b"valuable outside contents");
}

#[test]
fn saved_library_has_no_artificial_user_script_count_limit() {
    let fixture = Fixture::new();
    let library = fixture.library();
    let initial = load(&library);
    let mut save = request(&initial, "user.499");
    save.plugins.extend((0..500).map(|index| {
        copy(
            &format!("user.{index}"),
            "function run(ctx) { return ctx.text; }",
        )
    }));
    let saved = library.save(save).unwrap();
    assert!(saved.warning.is_none());
    assert_eq!(saved.plugins.len(), 547);
    let restarted = load(&fixture.library());
    assert_eq!(restarted.plugins.len(), 547);
    assert_eq!(restarted.selected_id, "user.499");
}
