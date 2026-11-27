use super::{
    defaults::DRAFT_ID,
    models::{id_key, PluginKind, StoredPlugin},
};
use crate::files::FileError;
use std::collections::{BTreeMap, BTreeSet};

/// PluginRegistry.swift:81–245; final free limit follows ToolbarPinResolver's newest item.
pub(super) fn merge(
    defaults: Vec<StoredPlugin>,
    persisted: Vec<StoredPlugin>,
) -> Result<Vec<StoredPlugin>, FileError> {
    merge_with_pin_migration(defaults, persisted, true)
}

pub(super) fn merge_for_save(
    defaults: Vec<StoredPlugin>,
    persisted: Vec<StoredPlugin>,
) -> Result<Vec<StoredPlugin>, FileError> {
    // Pinning actions have already been confirmed natively. Source saves must not
    // repeat the initial legacy/default migration or update dates through eviction.
    merge_with_pin_migration(defaults, persisted, false)
}

fn merge_with_pin_migration(
    defaults: Vec<StoredPlugin>,
    persisted: Vec<StoredPlugin>,
    migrate_pins: bool,
) -> Result<Vec<StoredPlugin>, FileError> {
    let mut canonical = canonicalize(persisted);
    for plugin in &mut canonical {
        plugin.normalize()?;
    }
    let builtins: BTreeMap<_, _> = defaults
        .iter()
        .filter(|p| p.kind == PluginKind::BuiltIn)
        .map(|p| (p.id.as_str(), p))
        .collect();
    let has_pinning = canonical
        .iter()
        .any(|p| p.is_pinned || p.shortcut_slot.is_some());
    let reset_legacy = has_pinning && legacy_auto_pinning(&canonical);
    let pinned: Vec<_> = canonical.iter().filter(|p| p.is_pinned).collect();
    let auto_assign = !pinned.is_empty() && pinned.iter().all(|p| p.shortcut_slot.is_none());
    let draft = defaults
        .iter()
        .find(|p| p.id == DRAFT_ID)
        .expect("validated catalog draft");
    let mut result = vec![canonical
        .iter()
        .find(|p| p.id == DRAFT_ID && p.kind == PluginKind::User)
        .map(|saved| {
            let mut item = saved.clone();
            item.name.clone_from(&draft.name);
            item.summary.clone_from(&draft.summary);
            if !has_pinning {
                clear_pin(&mut item);
            }
            item
        })
        .unwrap_or_else(|| draft.clone())];
    let mut present = BTreeSet::new();
    for saved in canonical.iter().filter(|p| p.kind == PluginKind::BuiltIn) {
        if let Some(original) = builtins.get(saved.id.as_str()) {
            let mut item = (**original).clone();
            item.is_enabled = saved.is_enabled;
            item.updated_at = saved.updated_at;
            if has_pinning && !reset_legacy {
                item.is_pinned = saved.is_pinned;
                item.shortcut_slot = saved.shortcut_slot;
                // Main leaves the default pinnedAt untouched: four default-pinned entries
                // retain their fresh default date; other built-ins fall back to updatedAt.
            }
            present.insert(item.id.clone());
            result.push(item);
        }
    }
    result.extend(
        defaults
            .iter()
            .filter(|p| p.kind == PluginKind::BuiltIn && !present.contains(&p.id))
            .cloned(),
    );
    result.extend(
        canonical
            .into_iter()
            .filter(|p| {
                p.kind == PluginKind::User
                    && p.id != DRAFT_ID
                    && !builtins.contains_key(p.id.as_str())
            })
            .map(|mut item| {
                if !has_pinning {
                    clear_pin(&mut item);
                }
                item
            }),
    );
    if migrate_pins {
        normalize_slots(&mut result, auto_assign);
        enforce_pin_limit(&mut result, super::pinning::pin_limit());
    }
    for plugin in &mut result {
        plugin.normalize()?;
    }
    Ok(result)
}

fn canonicalize(plugins: Vec<StoredPlugin>) -> Vec<StoredPlugin> {
    let last: BTreeMap<_, _> = plugins
        .iter()
        .enumerate()
        .map(|(index, plugin)| {
            (
                (id_key(&plugin.id), plugin.kind == PluginKind::BuiltIn),
                index,
            )
        })
        .collect();
    plugins
        .into_iter()
        .enumerate()
        .filter_map(|(index, plugin)| {
            (last.get(&(id_key(&plugin.id), plugin.kind == PluginKind::BuiltIn)) == Some(&index))
                .then_some(plugin)
        })
        .collect()
}

fn legacy_auto_pinning(plugins: &[StoredPlugin]) -> bool {
    let builtins: Vec<_> = plugins
        .iter()
        .filter(|p| p.kind == PluginKind::BuiltIn)
        .collect();
    if builtins.is_empty()
        || plugins
            .iter()
            .any(|p| p.kind == PluginKind::User && (p.is_pinned || p.shortcut_slot.is_some()))
    {
        return false;
    }
    let ids = [
        "builtin.trim-trailing-whitespace",
        "builtin.normalize-eol",
        "builtin.remove-empty-lines",
        "builtin.collapse-blank-lines",
        "builtin.remove-utf8-bom",
        "builtin.ensure-final-newline",
        "builtin.tabs-to-2-spaces",
        "builtin.tabs-to-4-spaces",
        "builtin.leading-4-spaces-to-tabs",
    ];
    builtins.iter().all(|p| {
        p.is_pinned
            && ids
                .iter()
                .position(|id| *id == p.id)
                .is_some_and(|index| p.shortcut_slot == Some(index as u8 + 1))
    })
}

fn normalize_slots(plugins: &mut [StoredPlugin], auto_assign: bool) {
    let mut used = BTreeSet::new();
    let mut count = 0;
    for plugin in plugins {
        if !plugin.is_pinned {
            plugin.shortcut_slot = None;
            continue;
        }
        if count >= 5 {
            clear_pin(plugin);
            continue;
        }
        count += 1;
        if !plugin
            .shortcut_slot
            .is_some_and(|slot| (1..=9).contains(&slot) && !used.contains(&slot))
        {
            plugin.shortcut_slot = if auto_assign {
                (1..=9).find(|slot| !used.contains(slot))
            } else {
                None
            };
        }
        if let Some(slot) = plugin.shortcut_slot {
            used.insert(slot);
        }
    }
}

// Keep the newest pins up to the slot limit.
fn enforce_pin_limit(plugins: &mut [StoredPlugin], limit: usize) {
    let mut pinned: Vec<usize> = (0..plugins.len())
        .filter(|&i| plugins[i].is_pinned)
        .collect();
    pinned.sort_by(|&a, &b| {
        let (a, b) = (&plugins[a], &plugins[b]);
        b.pinned_at
            .unwrap_or(b.updated_at)
            .total_cmp(&a.pinned_at.unwrap_or(a.updated_at))
            .then(b.id.cmp(&a.id))
    });
    let newest: Vec<usize> = pinned.into_iter().take(limit).collect();
    for (index, plugin) in plugins.iter_mut().enumerate() {
        if plugin.is_pinned && !newest.contains(&index) {
            clear_pin(plugin);
            plugin.updated_at = super::defaults::now();
        }
    }
}

fn clear_pin(plugin: &mut StoredPlugin) {
    plugin.is_pinned = false;
    plugin.pinned_at = None;
    plugin.shortcut_slot = None;
}
