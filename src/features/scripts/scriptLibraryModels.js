import { DEFAULT_SCRIPT_ID, SCRIPT_PLUGINS } from './scriptCatalog.js';

// Source: fixed main PluginTypes.swift and PluginRegistry's editable draft.
// Native replies supply the confirmed persistence version and permissions.
const fields = ['id', 'name', 'summary', 'source', 'isEnabled', 'kind', 'category', 'updatedAt', 'isPinned', 'pinnedAt', 'shortcutSlot'];
const categories = new Set(['general', 'extract', 'encodeDecode', 'namingStyle', 'cjkTypography', 'lineOps', 'markdown']);
const catalog = new Map(SCRIPT_PLUGINS.map(plugin => [plugin.id, plugin]));
const invalid = () => ({ code: 'scriptLibraryInvalidData' });
export const appleScriptTime = () => Date.now() / 1000 - 978307200;
export const libraryError = error => ({ code: typeof error?.code === 'string' ? error.code : 'scriptLibraryUnavailable' });

export function libraryPluginView(plugin) {
  const builtin = plugin.kind === 'builtIn' || plugin.id === DEFAULT_SCRIPT_ID ? catalog.get(plugin.id) : null;
  return Object.freeze({ ...plugin, editable: plugin.kind === 'user',
    ...(builtin ? { nameKey: builtin.nameKey, summaryKey: builtin.summaryKey } : {}) });
}

export function persistedScriptPlugin(plugin) {
  return Object.fromEntries(fields.map(field => [field, plugin[field] ?? null]));
}

export function normalizeScriptLibrary(raw) {
  if (!raw || !Array.isArray(raw.plugins) || !raw.plugins.length || typeof raw.selectedId !== 'string'
    || !(raw.version === null || typeof raw.version === 'string' && raw.version.length)
    || typeof raw.writable !== 'boolean' || raw.warning != null && typeof raw.warning?.code !== 'string') throw invalid();
  const ids = new Set();
  const plugins = raw.plugins.map(plugin => {
    if (!plugin || fields.slice(0, 4).some(field => typeof plugin[field] !== 'string') || !plugin.id || ids.has(plugin.id)
      || !['user', 'builtIn'].includes(plugin.kind) || !categories.has(plugin.category)
      || typeof plugin.isEnabled !== 'boolean' || typeof plugin.isPinned !== 'boolean'
      || !Number.isFinite(plugin.updatedAt) || !(plugin.pinnedAt == null || Number.isFinite(plugin.pinnedAt))
      || !(plugin.shortcutSlot == null || Number.isInteger(plugin.shortcutSlot) && plugin.shortcutSlot >= 1 && plugin.shortcutSlot <= 9)) throw invalid();
    ids.add(plugin.id);
    return Object.freeze(persistedScriptPlugin(plugin));
  });
  if (!ids.has(raw.selectedId)) throw invalid();
  return { plugins, selectedId: raw.selectedId, version: raw.version, writable: raw.writable,
    warning: raw.warning ? libraryError(raw.warning) : null };
}

export function fallbackScriptLibrary(t) {
  const draft = SCRIPT_PLUGINS.find(plugin => plugin.id === DEFAULT_SCRIPT_ID);
  return { plugins: [Object.freeze({ id: draft.id, name: t(draft.nameKey), summary: t(draft.summaryKey),
    source: draft.source, kind: 'user', category: 'general', isEnabled: true, updatedAt: appleScriptTime(),
    isPinned: false, pinnedAt: null, shortcutSlot: null })], selectedId: draft.id, version: null, writable: false, warning: null };
}
