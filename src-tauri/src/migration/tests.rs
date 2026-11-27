use super::{
    backup::{valid_id, ImportBackups},
    commands::{read_source, PickKind},
    drafts, plist_prefs, probe, scripts,
};
use chrono::{TimeZone, Utc};
use plist::{Dictionary, Value as Plist};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, path::Path};

fn preferences_fixture() -> Plist {
    let mut dictionary = Dictionary::new();
    dictionary.insert("editor.fontSize".into(), Plist::Integer(17.into()));
    dictionary.insert("editor.minimap".into(), Plist::Boolean(true));
    dictionary.insert(
        "editor.rulers".into(),
        Plist::Array(vec![Plist::Integer(72.into()), Plist::Integer(100.into())]),
    );
    dictionary.insert("workspace.sidebar.width".into(), Plist::Real(311.5));
    dictionary.insert(
        "editor.cursorBlinking".into(),
        Plist::String("phase".into()),
    );
    // Wrong type: reported, never guessed.
    dictionary.insert("editor.tabSize".into(), Plist::String("4".into()));
    dictionary.insert(
        "com.yyl.notePadPlusPlusPlus.snippets".into(),
        Plist::Data(
            br#"[{"id":"0F8FAD5B-D9CB-469F-A165-70867728950E","name":"Date","prefix":"date","content":"$DATE"}]"#
                .to_vec(),
        ),
    );
    dictionary.insert(
        "notePadPlusPlusPlus.searchHistory".into(),
        Plist::Array(vec![
            Plist::String("alpha".into()),
            Plist::String("中文".into()),
        ]),
    );
    dictionary.insert(
        "notePadPlusPlusPlus.aiModel".into(),
        Plist::String("deepseek-v4-flash".into()),
    );
    // Recognized and ignored.
    dictionary.insert(
        "notePadPlusPlusPlus.workflowPinnedTemplateTimestamps".into(),
        Plist::Data(b"{}".to_vec()),
    );
    dictionary.insert(
        "pipeline.batch.globPattern".into(),
        Plist::String("*.md".into()),
    );
    dictionary.insert(
        "com.yyl.notePadPlusPlusPlus.entitlement".into(),
        Plist::String("pro".into()),
    );
    dictionary.insert(
        "notePadPlusPlusPlus.analytics.clientID".into(),
        Plist::String("x".into()),
    );
    dictionary.insert(
        "notePadPlusPlusPlus.aiUsageCount".into(),
        Plist::Integer(3.into()),
    );
    dictionary.insert(
        "notePadPlusPlusPlus.columnSelectionEnabled".into(),
        Plist::Boolean(true),
    );
    dictionary.insert(
        "notePadPlusPlusPlus.recentWorkspaces".into(),
        Plist::Array(vec![Plist::String("/Users/a/project".into())]),
    );
    dictionary.insert(
        "NSWindow Frame main".into(),
        Plist::String("0 0 1 1".into()),
    );
    Plist::Dictionary(dictionary)
}

fn binary(value: &Plist) -> Vec<u8> {
    let mut bytes = Vec::new();
    value.to_writer_binary(&mut bytes).unwrap();
    bytes
}

fn xml(value: &Plist) -> Vec<u8> {
    let mut bytes = Vec::new();
    value.to_writer_xml(&mut bytes).unwrap();
    bytes
}

#[test]
fn binary_and_xml_plists_map_only_allow_listed_keys() {
    let fixture = preferences_fixture();
    for (bytes, expected) in [(binary(&fixture), "binary"), (xml(&fixture), "xml")] {
        let mut ignored = BTreeMap::new();
        let (preferences, format) = plist_prefs::parse(&bytes, &mut ignored).unwrap();
        assert_eq!(format, expected);
        let values = &preferences.values;
        assert_eq!(values["editor.fontSize"], json!(17));
        assert_eq!(values["editor.minimap"], json!(true));
        assert_eq!(values["editor.rulers"], json!([72, 100]));
        assert_eq!(values["workspace.sidebar.width"], json!(311.5));
        assert_eq!(values["editor.cursorBlinking"], json!("phase"));
        assert_eq!(
            values["com.yyl.notePadPlusPlusPlus.snippets"][0]["prefix"],
            json!("date")
        );
        assert_eq!(
            values["notePadPlusPlusPlus.searchHistory"],
            json!(["alpha", "中文"])
        );
        assert_eq!(preferences.skipped_keys, vec!["editor.tabSize".to_string()]);
        // Purchase, analytics, usage, pipelines and window keys never become values.
        assert_eq!(values.len(), 8, "{values:?}");
        assert!(!values.keys().any(|key| key.contains("entitlement")
            || key.contains("analytics")
            || key.contains("Usage")
            || key.contains("workflow")
            || key.contains("NSWindow")));
        assert_eq!(
            ignored,
            BTreeMap::from([
                ("aiUsage", 1),
                ("analytics", 1),
                ("columnSelection", 1),
                ("license", 1),
                ("pipelines", 2),
                ("workspaces", 1),
            ])
        );
    }
}

#[test]
fn plist_headers_and_roots_are_checked() {
    let mut ignored = BTreeMap::new();
    assert_eq!(
        plist_prefs::format(b"\xEF\xBB\xBF  <?xml version"),
        Some("xml")
    );
    assert_eq!(plist_prefs::format(b"{\"a\":1}"), None);
    let error = plist_prefs::parse(b"not a plist", &mut ignored).unwrap_err();
    assert_eq!(error.code, "macImportPlistInvalid");
    let array = binary(&Plist::Array(vec![Plist::Boolean(true)]));
    assert_eq!(
        plist_prefs::parse(&array, &mut ignored).unwrap_err().code,
        "macImportPlistInvalid"
    );
    // Snippet data that is not the expected JSON is skipped, not guessed.
    let mut dictionary = Dictionary::new();
    dictionary.insert(
        "com.yyl.notePadPlusPlusPlus.snippets".into(),
        Plist::Data(b"[{\"name\":1}]".to_vec()),
    );
    dictionary.insert(
        "notePadPlusPlusPlus.wordWrapEnabled".into(),
        Plist::Integer(0.into()),
    );
    let (preferences, _) =
        plist_prefs::parse(&binary(&Plist::Dictionary(dictionary)), &mut ignored).unwrap();
    assert_eq!(
        preferences.skipped_keys,
        vec!["com.yyl.notePadPlusPlusPlus.snippets".to_string()]
    );
    assert_eq!(
        preferences.values["notePadPlusPlusPlus.wordWrapEnabled"],
        json!(false)
    );
}

#[test]
fn script_libraries_keep_readable_entries_and_refuse_future_objects() {
    let library = json!([
        {"id": "user.script.a", "name": "A", "summary": "s", "source": "function run(ctx) {}",
         "isEnabled": true, "kind": "user", "category": "lineOps", "updatedAt": 700000000.5, "isPinned": true},
        // Older entry without category / isPinned.
        {"id": "user.script.b", "name": "B", "summary": "", "source": "x", "isEnabled": false,
         "kind": "user", "updatedAt": 1},
        {"id": "user.script.c", "name": "C", "summary": "", "source": "y", "isEnabled": true,
         "kind": "user", "category": "fromTheFuture", "updatedAt": 2},
        {"id": "builtin.to-uppercase", "name": "", "summary": "", "source": "", "isEnabled": false,
         "kind": "builtIn", "category": "general", "updatedAt": 3},
        {"id": "", "kind": "user", "source": "z"},
        {"id": "user.script.d", "kind": "plugin", "source": "z"},
        "not an object"
    ]);
    let parsed = scripts::parse(&serde_json::to_vec(&library).unwrap()).unwrap();
    assert_eq!(parsed.entries.len(), 4);
    assert_eq!(parsed.skipped, 3);
    assert_eq!(parsed.unknown_categories, 1);
    assert_eq!(parsed.entries[0].category, "lineOps");
    assert!(parsed.entries[0].was_pinned);
    assert_eq!(parsed.entries[0].updated_at, 700000000.5);
    assert_eq!(parsed.entries[1].category, "general");
    assert!(!parsed.entries[1].is_enabled && !parsed.entries[1].was_pinned);
    assert_eq!(parsed.entries[2].category, "general");
    assert_eq!(parsed.entries[3].kind, "builtIn");
    let future = scripts::parse(br#"{"schemaVersion":2,"plugins":[]}"#).unwrap_err();
    assert_eq!(future.code, "macImportScriptsUnsupported");
    assert_eq!(
        scripts::parse(b"[").unwrap_err().code,
        "macImportScriptsInvalid"
    );
}

#[test]
fn sessions_yield_untitled_drafts_and_count_file_tabs() {
    let session = json!({"activeIndex": 1, "items": [
        {"kind": "file", "filePath": "/Users/a/x.txt", "bookmarkData": "AAAA", "title": "x.txt"},
        {"kind": "untitled", "title": "Untitled-2", "text": "draft\r\nbody", "savedText": "", "isPinned": true},
        {"kind": "untitled", "title": " ", "text": "second"},
        {"kind": "untitled", "title": "no text"}
    ]});
    let parsed = drafts::parse(&serde_json::to_vec(&session).unwrap()).unwrap();
    assert_eq!(parsed.file_tabs, 1);
    assert_eq!(parsed.drafts.len(), 2);
    assert_eq!(parsed.drafts[0].text, "draft\r\nbody");
    assert!(parsed.drafts[0].is_pinned);
    assert_eq!(parsed.drafts[1].title, "Untitled");
    assert_eq!(
        drafts::parse(b"[]").unwrap_err().code,
        "macImportSessionInvalid"
    );
}

fn tree_hash(root: &Path) -> String {
    let mut paths: Vec<_> = walk(root);
    paths.sort();
    let mut hasher = Sha256::new();
    for path in paths {
        hasher.update(path.to_string_lossy().as_bytes());
        hasher.update(fs::read(&path).unwrap());
    }
    format!("{:x}", hasher.finalize())
}

fn walk(root: &Path) -> Vec<std::path::PathBuf> {
    let mut files = Vec::new();
    for entry in fs::read_dir(root).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files.extend(walk(&path));
        } else {
            files.push(path);
        }
    }
    files
}

fn container(root: &Path) -> std::path::PathBuf {
    let library = root.join("com.yyl.notePadPlusPlusPlus/Data/Library");
    fs::create_dir_all(library.join("Preferences")).unwrap();
    fs::create_dir_all(library.join("Application Support/notePadPlusPlusPlus")).unwrap();
    fs::create_dir_all(library.join("Application Support/com.yyl.notePadPlusPlusPlus")).unwrap();
    fs::create_dir_all(library.join("Application Support/notePad+++")).unwrap();
    fs::write(
        library.join("Preferences/com.yyl.notePadPlusPlusPlus.plist"),
        binary(&preferences_fixture()),
    )
    .unwrap();
    fs::write(
        library.join("Application Support/notePadPlusPlusPlus/script-plugins.json"),
        br#"[{"id":"user.script.a","name":"A","summary":"","source":"s","isEnabled":true,"kind":"user","updatedAt":1}]"#,
    )
    .unwrap();
    fs::write(
        library.join("Application Support/com.yyl.notePadPlusPlusPlus/open-tabs-session.json"),
        br#"{"items":[{"kind":"untitled","title":"T","text":"x"}]}"#,
    )
    .unwrap();
    fs::write(
        library.join("Application Support/notePad+++/workflow_templates.json"),
        br#"[{"id":"a"},{"id":"b"},{"id":"c"}]"#,
    )
    .unwrap();
    fs::write(
        library.join("Application Support/notePad+++/workspace_bookmarks.json"),
        br#"{"workspaceBookmarks":{}}"#,
    )
    .unwrap();
    library
}

#[test]
fn folders_are_probed_at_fixed_paths_and_never_modified() {
    let temporary = tempfile::tempdir().unwrap();
    let library = container(temporary.path());
    let before = tree_hash(temporary.path());
    for chosen in [
        temporary.path().to_path_buf(),
        temporary.path().join("com.yyl.notePadPlusPlusPlus"),
        library.clone(),
    ] {
        let source = read_source(&chosen, PickKind::Folder).unwrap();
        assert_eq!(
            source.formats,
            vec![
                "plist(binary)",
                "script-plugins(array)",
                "open-tabs-session(object)"
            ]
        );
        assert_eq!(source.scripts.as_ref().unwrap().entries.len(), 1);
        assert_eq!(source.drafts.as_ref().unwrap().len(), 1);
        assert_eq!(
            source.ignored["pipelines"], 5,
            "3 templates and 2 plist keys"
        );
        assert_eq!(source.ignored["annotations"], 1);
        assert!(source.problems.is_empty());
    }
    // A flat folder with the files placed side by side.
    let flat = temporary.path().join("flat");
    fs::create_dir(&flat).unwrap();
    fs::copy(
        library.join("Application Support/notePadPlusPlusPlus/script-plugins.json"),
        flat.join("script-plugins.json"),
    )
    .unwrap();
    let source = read_source(&flat, PickKind::Folder).unwrap();
    assert!(source.preferences.is_none() && source.scripts.is_some());
    // Single files are recognized by name or shape.
    let single = read_source(
        &library.join("Preferences/com.yyl.notePadPlusPlusPlus.plist"),
        PickKind::File,
    )
    .unwrap();
    assert_eq!(single.formats, vec!["plist(binary)"]);
    fs::write(flat.join("export.json"), br#"{"items":[]}"#).unwrap();
    let session = read_source(&flat.join("export.json"), PickKind::File).unwrap();
    assert_eq!(session.drafts.unwrap().len(), 0);
    fs::write(flat.join("other.json"), br#"{"a":1}"#).unwrap();
    assert_eq!(
        read_source(&flat.join("other.json"), PickKind::File)
            .unwrap_err()
            .code,
        "macImportUnsupportedFile"
    );
    let empty = temporary.path().join("empty");
    fs::create_dir(&empty).unwrap();
    assert_eq!(
        read_source(&empty, PickKind::Folder).unwrap_err().code,
        "macImportNothingFound"
    );
    fs::remove_dir_all(&flat).unwrap();
    fs::remove_dir(&empty).unwrap();
    assert_eq!(
        tree_hash(temporary.path()),
        before,
        "source bytes unchanged"
    );
}

#[test]
fn bad_files_are_reported_without_hiding_the_others() {
    let temporary = tempfile::tempdir().unwrap();
    let library = container(temporary.path());
    fs::write(
        library.join("Application Support/notePadPlusPlusPlus/script-plugins.json"),
        br#"{"schemaVersion":2}"#,
    )
    .unwrap();
    let source = read_source(temporary.path(), PickKind::Folder).unwrap();
    assert!(source.scripts.is_none() && source.preferences.is_some());
    assert_eq!(source.problems.len(), 1);
    assert_eq!(source.problems[0].source, "scripts");
    assert_eq!(source.problems[0].code, "macImportScriptsUnsupported");
}

#[cfg(unix)]
#[test]
fn links_are_refused() {
    let temporary = tempfile::tempdir().unwrap();
    let outside = temporary.path().join("outside.json");
    fs::write(&outside, b"[]").unwrap();
    let folder = temporary.path().join("folder");
    fs::create_dir(&folder).unwrap();
    std::os::unix::fs::symlink(&outside, folder.join("script-plugins.json")).unwrap();
    let source = read_source(&folder, PickKind::Folder).unwrap();
    assert!(source.scripts.is_none());
    assert_eq!(source.problems[0].code, "macImportLink");
    assert_eq!(
        probe::read_limited(&folder.join("script-plugins.json"))
            .unwrap_err()
            .code,
        "macImportLink"
    );
}

#[test]
fn backups_record_undo_and_stay_inside_their_folder() {
    let temporary = tempfile::tempdir().unwrap();
    let backups = ImportBackups::new(temporary.path().join("ImportBackups"));
    assert!(backups.latest().unwrap().is_none());
    assert_eq!(
        backups.write(json!([1]), Utc::now()).unwrap_err().code,
        "macImportBackupInvalid"
    );
    let time = Utc.with_ymd_and_hms(2026, 10, 6, 8, 30, 0).unwrap();
    let id = backups
        .write(
            json!({"categories": {"searchHistory": {"before": [], "after": ["a"]}}}),
            time,
        )
        .unwrap();
    assert!(valid_id(&id) && id.starts_with("20261006-083000-"), "{id}");
    let latest = backups.latest().unwrap().unwrap();
    assert_eq!(latest.id, id);
    assert_eq!(
        latest.record["categories"]["searchHistory"]["after"],
        json!(["a"])
    );
    for bad in ["../x", "20261006-083000-zzzz", "20261006-083000-abcd/.."] {
        assert_eq!(
            backups.mark_undone(bad, time).unwrap_err().code,
            "macImportBackupInvalid"
        );
    }
    backups.mark_undone(&id, time).unwrap();
    assert!(
        backups.latest().unwrap().is_none(),
        "an undone import is final"
    );
    for second in 0..12 {
        let at = Utc.with_ymd_and_hms(2026, 10, 7, 0, 0, second).unwrap();
        backups.write(json!({"n": second}), at).unwrap();
    }
    let kept = fs::read_dir(temporary.path().join("ImportBackups"))
        .unwrap()
        .count();
    assert_eq!(kept, 10);
    assert_eq!(backups.latest().unwrap().unwrap().record["n"], json!(11));
}
