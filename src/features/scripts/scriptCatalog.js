import data from './catalogData.json' with { type: 'json' };

// Fixed main PluginRegistry/PluginTypes; generated sources are bundled data.
// User changes to the draft belong to the script store, not this initial catalog.
export const SCRIPT_CATALOG_SOURCE = data.sourceCommit;
export const DEFAULT_SCRIPT_ID = data.defaultScriptId;
export const SCRIPT_CATEGORIES = Object.freeze(data.categories.map(Object.freeze));
export const SCRIPT_PLUGINS = Object.freeze(data.plugins.map(Object.freeze));
