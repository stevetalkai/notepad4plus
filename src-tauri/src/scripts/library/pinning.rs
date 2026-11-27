use super::{
    defaults,
    models::{id_key, invalid, same_id, PluginKind, StoredPlugin},
};
use crate::files::FileError;
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};

// Five pinned slots (macOS keeps one for its free edition). Neither a browser
// flag nor a supplied timestamp can increase this limit.
pub(crate) const PIN_LIMIT: usize = 5;

pub(super) fn pin_limit() -> usize {
    PIN_LIMIT
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LibraryPinningRequest {
    pub version: Option<String>,
    pub id: String,
    pub locale: String,
    pub action: PinningAction,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum PinningAction {
    Pin {
        value: bool,
    },
    Slot {
        #[serde(deserialize_with = "slot_value")]
        value: Option<u8>,
    },
}

fn slot_value<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u8>, D::Error> {
    Option::<u8>::deserialize(d)
}

pub(super) fn main_window(label: &str) -> Result<(), FileError> {
    if label == "main" {
        Ok(())
    } else {
        Err(FileError::new(
            "scriptLibraryUnavailable",
            "main window required for script pinning",
        ))
    }
}

/// Ordinary source/selection saves cannot change confirmed native pin preferences.
/// New entries have no pin, even if a client supplies pin metadata for them.
pub(super) fn retain_confirmed(plugins: &mut [StoredPlugin], confirmed: &[StoredPlugin]) {
    let pins: BTreeMap<_, _> = confirmed
        .iter()
        .map(|p| ((id_key(&p.id), p.kind == PluginKind::BuiltIn), p))
        .collect();
    for plugin in plugins {
        if let Some(previous) = pins.get(&(id_key(&plugin.id), plugin.kind == PluginKind::BuiltIn))
        {
            plugin.is_pinned = previous.is_pinned;
            plugin.pinned_at = previous.pinned_at;
            plugin.shortcut_slot = previous.shortcut_slot;
        } else {
            clear_pin(plugin, None);
        }
    }
}

/// EditorViewModel.swift:6984–7062; workflows are outside this application's scope.
pub(super) fn apply(
    plugins: &mut [StoredPlugin],
    id: &str,
    action: PinningAction,
) -> Result<(), FileError> {
    let index = plugins
        .iter()
        .position(|p| same_id(&p.id, id))
        .ok_or_else(|| invalid("script is absent from the confirmed library"))?;
    let now = defaults::now();
    match action {
        PinningAction::Pin { value } => {
            if plugins[index].is_pinned == value {
                return Ok(());
            }
            if value {
                make_room(plugins, index, now);
                let used: BTreeSet<_> = plugins
                    .iter()
                    .enumerate()
                    .filter(|(i, p)| *i != index && p.is_pinned)
                    .filter_map(|(_, p)| p.shortcut_slot)
                    .collect();
                let plugin = &mut plugins[index];
                plugin.is_pinned = true;
                plugin.pinned_at = Some(now);
                if plugin.shortcut_slot.is_none() {
                    plugin.shortcut_slot = (1..=9).find(|slot| !used.contains(slot));
                }
                plugin.updated_at = now;
            } else {
                clear_pin(&mut plugins[index], Some(now));
            }
        }
        PinningAction::Slot { value } => {
            if value.is_some_and(|slot| !(1..=9).contains(&slot)) {
                return Err(invalid("script shortcut slot must be between 1 and 9"));
            }
            if plugins[index].shortcut_slot == value {
                return Ok(());
            }
            if let Some(slot) = value {
                if !plugins[index].is_pinned {
                    make_room(plugins, index, now);
                }
                for (other, plugin) in plugins.iter_mut().enumerate() {
                    if other != index && plugin.shortcut_slot == Some(slot) {
                        // Main relinquishes the conflicting number, not the pin itself.
                        plugin.shortcut_slot = None;
                        plugin.updated_at = now;
                    }
                }
                plugins[index].is_pinned = true;
                plugins[index].pinned_at.get_or_insert(now);
            } else if !plugins[index].is_pinned {
                plugins[index].pinned_at = None;
            }
            plugins[index].shortcut_slot = value;
            plugins[index].updated_at = now;
        }
    }
    Ok(())
}

fn make_room(plugins: &mut [StoredPlugin], target: usize, now: f64) {
    while plugins.iter().filter(|p| p.is_pinned).count() >= pin_limit() {
        let oldest = plugins
            .iter()
            .enumerate()
            .filter(|(index, p)| *index != target && p.is_pinned)
            .min_by(|(_, a), (_, b)| {
                a.pinned_at
                    .unwrap_or(a.updated_at)
                    .total_cmp(&b.pinned_at.unwrap_or(b.updated_at))
                    .then_with(|| id_key(&a.id).cmp(&id_key(&b.id)))
            })
            .map(|(index, _)| index);
        let Some(index) = oldest else { break };
        clear_pin(&mut plugins[index], Some(now));
    }
}

fn clear_pin(plugin: &mut StoredPlugin, updated_at: Option<f64>) {
    plugin.is_pinned = false;
    plugin.pinned_at = None;
    plugin.shortcut_slot = None;
    if let Some(date) = updated_at {
        plugin.updated_at = date;
    }
}
