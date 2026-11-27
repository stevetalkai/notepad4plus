use super::{
    defaults, merge,
    models::{PluginCategory, PluginKind, StoredPlugin},
};
use serde_json::json;
use std::collections::BTreeMap;

fn plain_defaults() -> Vec<StoredPlugin> {
    let mut plugins = defaults::plugins("en").unwrap();
    for plugin in &mut plugins {
        plugin.is_pinned = false;
        plugin.pinned_at = None;
        plugin.shortcut_slot = None;
        plugin.updated_at = 1.0;
    }
    plugins
}

fn user(id: &str, source: &str) -> StoredPlugin {
    StoredPlugin {
        id: id.into(),
        name: id.into(),
        summary: "user summary".into(),
        source: source.into(),
        is_enabled: true,
        kind: PluginKind::User,
        category: PluginCategory::General,
        updated_at: 20.0,
        is_pinned: false,
        pinned_at: None,
        shortcut_slot: None,
        extra: BTreeMap::new(),
    }
}

#[test]
fn fixed_catalog_has_46_original_builtins_and_editable_foo_bar_draft_in_all_locales() {
    for locale in [
        "en", "zh-Hans", "ja", "ko", "de", "fr", "es", "it", "pt-BR", "ru", "sv",
    ] {
        let plugins = defaults::plugins(locale).unwrap();
        assert_eq!(plugins.len(), 47);
        assert_eq!(plugins[0].id, defaults::DRAFT_ID);
        assert_eq!(plugins[0].kind, PluginKind::User);
        assert!(plugins[0].source.contains("new RegExp(\"foo\", \"g\")"));
        assert_eq!(
            plugins
                .iter()
                .filter(|plugin| plugin.kind == PluginKind::BuiltIn)
                .count(),
            46
        );
        assert!(plugins.iter().all(|plugin| plugin.is_enabled
            && !plugin.name.is_empty()
            && !plugin.summary.is_empty()));
        let pins: BTreeMap<_, _> = plugins
            .iter()
            .filter(|plugin| plugin.is_pinned)
            .map(|plugin| (plugin.id.as_str(), plugin.shortcut_slot))
            .collect();
        assert_eq!(
            pins,
            BTreeMap::from([
                ("builtin.json-format-pretty", Some(3)),
                ("builtin.json-minify", Some(4)),
                ("builtin.to-uppercase", Some(1)),
                ("builtin.to-lowercase", Some(2)),
            ])
        );
        let view = defaults::response_plugins(&plugins).unwrap();
        assert!(view[0].editable);
        assert!(view.iter().skip(1).all(|plugin| !plugin.editable
            && plugin.name_key.is_some()
            && plugin.summary_key.is_some()));
    }
}

#[test]
fn duplicates_keep_last_record_and_last_position_without_losing_user_metadata() {
    let mut last = user("user.a", "last source");
    last.extra
        .insert("futureSettings".into(), json!({"mode":"later"}));
    let mut foreign_builtin = user("builtin.unknown", "unknown built-in");
    foreign_builtin.kind = PluginKind::BuiltIn;
    let result = merge::merge(
        plain_defaults(),
        vec![
            user("user.a", "first source"),
            user("user.b", "middle"),
            last,
            foreign_builtin,
        ],
    )
    .unwrap();
    let users: Vec<_> = result
        .iter()
        .filter(|plugin| plugin.kind == PluginKind::User && plugin.id != defaults::DRAFT_ID)
        .collect();
    assert_eq!(
        users
            .iter()
            .map(|plugin| plugin.id.as_str())
            .collect::<Vec<_>>(),
        ["user.b", "user.a"]
    );
    assert_eq!(users[1].source, "last source");
    assert_eq!(users[1].extra["futureSettings"], json!({"mode":"later"}));
    assert!(!result.iter().any(|plugin| plugin.id == "builtin.unknown"));
}

#[test]
fn builtin_source_name_category_and_user_collision_are_replaced_by_fixed_defaults() {
    let defaults = plain_defaults();
    let mut saved = defaults[1].clone();
    saved.source = "malicious source".into();
    saved.name = "changed name".into();
    saved.summary = "changed summary".into();
    saved.category = PluginCategory::Extract;
    saved.is_enabled = false;
    saved.updated_at = 123.5;
    let collision = user(&saved.id, "user collision");
    let result = merge::merge(defaults.clone(), vec![saved, collision]).unwrap();
    assert_eq!(result[1].source, defaults[1].source);
    assert_eq!(result[1].name, defaults[1].name);
    assert_eq!(result[1].summary, defaults[1].summary);
    assert_eq!(result[1].category, defaults[1].category);
    assert!(!result[1].is_enabled);
    assert_eq!(result[1].updated_at, 123.5);
    assert_eq!(
        result
            .iter()
            .filter(|plugin| plugin.id == defaults[1].id)
            .count(),
        1
    );
}

#[test]
fn stored_draft_source_and_extra_metadata_survive_locale_change_but_labels_follow_locale() {
    let mut draft = user(defaults::DRAFT_ID, "draft keeps this text");
    draft.category = PluginCategory::LineOps;
    draft.extra.insert("future".into(), json!(42));
    let ja = defaults::plugins("ja").unwrap();
    let result = merge::merge(ja.clone(), vec![draft]).unwrap();
    assert_eq!(result[0].source, "draft keeps this text");
    assert_eq!(result[0].name, ja[0].name);
    assert_eq!(result[0].summary, ja[0].summary);
    assert_eq!(result[0].category, PluginCategory::LineOps);
    assert_eq!(result[0].extra["future"], json!(42));
}

#[test]
fn legacy_automatic_slots_reset_to_new_defaults() {
    let mut defaults = defaults::plugins("en").unwrap();
    for plugin in &mut defaults {
        if plugin.is_pinned {
            plugin.pinned_at = Some(if plugin.id == "builtin.to-lowercase" {
                1000.0
            } else {
                100.0
            });
        }
    }
    let mut old = defaults
        .iter()
        .find(|plugin| plugin.id == "builtin.trim-trailing-whitespace")
        .unwrap()
        .clone();
    old.is_pinned = true;
    old.pinned_at = Some(5000.0);
    old.shortcut_slot = Some(1);
    let result = merge::merge(defaults, vec![old]).unwrap();
    let pins: BTreeMap<_, _> = result
        .iter()
        .filter(|plugin| plugin.is_pinned)
        .map(|plugin| (plugin.id.as_str(), plugin.shortcut_slot))
        .collect();
    assert_eq!(
        pins,
        BTreeMap::from([
            ("builtin.json-format-pretty", Some(3)),
            ("builtin.json-minify", Some(4)),
            ("builtin.to-uppercase", Some(1)),
            ("builtin.to-lowercase", Some(2)),
        ])
    );
}

#[test]
fn pins_within_the_limit_keep_their_numbers_and_dates() {
    let mut a = user("user.a", "a");
    a.is_pinned = true;
    a.pinned_at = Some(100.0);
    a.shortcut_slot = Some(3);
    let mut z = user("user.z", "z");
    z.is_pinned = true;
    z.pinned_at = Some(100.0);
    z.shortcut_slot = Some(9);
    let result = merge::merge(plain_defaults(), vec![a, z]).unwrap();
    let pins: Vec<_> = result
        .iter()
        .filter(|plugin| plugin.is_pinned)
        .map(|plugin| (plugin.id.as_str(), plugin.shortcut_slot, plugin.pinned_at))
        .collect();
    assert_eq!(
        pins,
        [
            ("user.a", Some(3), Some(100.0)),
            ("user.z", Some(9), Some(100.0))
        ]
    );
}

#[test]
fn main_five_item_limit_keeps_the_first_five_pins() {
    let users = (1..=6)
        .map(|index| {
            let mut plugin = user(&format!("user.{index}"), "source");
            plugin.is_pinned = true;
            plugin.pinned_at = Some(index as f64 * 100.0);
            plugin.shortcut_slot = Some(index);
            plugin
        })
        .collect();
    let result = merge::merge(plain_defaults(), users).unwrap();
    assert_eq!(
        result
            .iter()
            .filter(|plugin| plugin.is_pinned)
            .map(|plugin| plugin.id.as_str())
            .collect::<Vec<_>>(),
        ["user.1", "user.2", "user.3", "user.4", "user.5"]
    );
    assert!(
        !result
            .iter()
            .find(|plugin| plugin.id == "user.6")
            .unwrap()
            .is_pinned
    );
}

#[test]
fn all_missing_slots_auto_assign_but_duplicate_explicit_slot_is_cleared() {
    let mut a = user("user.a", "a");
    a.is_pinned = true;
    a.pinned_at = Some(10.0);
    let mut b = user("user.b", "b");
    b.is_pinned = true;
    b.pinned_at = Some(20.0);
    let slots = |plugins: &[StoredPlugin]| {
        plugins
            .iter()
            .filter(|plugin| plugin.is_pinned)
            .map(|plugin| (plugin.id.clone(), plugin.shortcut_slot))
            .collect::<Vec<_>>()
    };
    let auto = merge::merge(plain_defaults(), vec![a.clone(), b.clone()]).unwrap();
    assert_eq!(
        slots(&auto),
        [("user.a".into(), Some(1)), ("user.b".into(), Some(2))]
    );
    a.shortcut_slot = Some(1);
    b.shortcut_slot = Some(1);
    let explicit = merge::merge(plain_defaults(), vec![a, b]).unwrap();
    assert_eq!(
        slots(&explicit),
        [("user.a".into(), Some(1)), ("user.b".into(), None)]
    );
}

#[test]
fn default_pinned_builtin_keeps_new_default_date_while_other_builtin_uses_updated_at() {
    for (id, should_keep_builtin) in [
        ("builtin.to-uppercase", true),
        ("builtin.remove-empty-lines", false),
    ] {
        let mut defaults = plain_defaults();
        if should_keep_builtin {
            let original = defaults.iter_mut().find(|plugin| plugin.id == id).unwrap();
            original.is_pinned = true;
            original.pinned_at = Some(1000.0);
            original.shortcut_slot = Some(1);
        }
        let mut saved = defaults
            .iter()
            .find(|plugin| plugin.id == id)
            .unwrap()
            .clone();
        saved.is_pinned = true;
        saved.pinned_at = Some(9000.0);
        saved.updated_at = 10.0;
        saved.shortcut_slot = Some(5);
        let mut extra = user("user.newer", "source");
        extra.is_pinned = true;
        extra.pinned_at = Some(500.0);
        extra.shortcut_slot = Some(6);
        let result = merge::merge(defaults, vec![saved, extra]).unwrap();
        let builtin = result.iter().find(|plugin| plugin.id == id).unwrap();
        assert!(builtin.is_pinned);
        assert_eq!(
            builtin.pinned_at,
            Some(if should_keep_builtin { 1000.0 } else { 10.0 })
        );
    }
}

#[test]
fn nullable_legacy_defaults_and_invalid_integer_slots_match_main_decoding() {
    for slot in [json!(-1), json!(0), json!(10), json!(1000), json!(null)] {
        let plugin: StoredPlugin = serde_json::from_value(json!({
            "id":"user.old", "name":"old", "summary":"", "source":"", "isEnabled":true,
            "kind":"user", "updatedAt":12.25, "category":null, "isPinned":null, "shortcutSlot":slot,
        }))
        .unwrap();
        assert_eq!(plugin.category, PluginCategory::General);
        assert!(!plugin.is_pinned);
        assert_eq!(plugin.shortcut_slot, None);
    }
    let mut bad = user("user.bad", "source");
    bad.updated_at = f64::INFINITY;
    assert_eq!(
        merge::merge(plain_defaults(), vec![bad]).unwrap_err().code,
        "scriptLibraryInvalid"
    );
}

#[test]
fn canonically_equivalent_user_ids_deduplicate_by_last_record_without_rewriting_id_spelling() {
    let result = merge::merge(
        plain_defaults(),
        vec![
            user("user.caf\u{e9}", "first"),
            user("user.cafe\u{301}", "last"),
        ],
    )
    .unwrap();
    let users: Vec<_> = result
        .iter()
        .filter(|plugin| plugin.id.starts_with("user.caf"))
        .collect();
    assert_eq!(users.len(), 1);
    assert_eq!(users[0].id, "user.cafe\u{301}");
    assert_eq!(users[0].source, "last");
    assert_eq!(
        super::models::resolve_selection(&result, Some("user.caf\u{e9}")),
        "user.cafe\u{301}"
    );
}
