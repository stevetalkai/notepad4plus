// Merge plan for the macOS script library (source-r14-data.md §6.4). Existing
// scripts here are never overwritten or deleted: identical scripts are
// skipped, conflicting ids get a new id, taken names get "-2" suffixes, and
// imported scripts are never pinned. Re-importing the same source is a no-op.
import { DEFAULT_SCRIPT_ID, SCRIPT_PLUGINS } from '../scripts/scriptCatalog.js';
import { trimScriptName, uniqueScriptName } from '../scripts/scriptPluginPresentation.js';

const DEFAULT_DRAFT_SOURCE = SCRIPT_PLUGINS.find(plugin => plugin.id === DEFAULT_SCRIPT_ID).source;
const BUILT_IN_IDS = new Set(SCRIPT_PLUGINS.filter(plugin => plugin.id !== DEFAULT_SCRIPT_ID).map(plugin => plugin.id));
const nfc = text => text.normalize('NFC');
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The same script imported earlier may carry a "-2" suffix or a new id.
function sameScript(plugin, entry) {
  if (plugin.kind !== 'user' || plugin.id === DEFAULT_SCRIPT_ID) return false;
  const name = trimScriptName(entry.name);
  // An empty summary was filled with the "User saved script" placeholder.
  const summary = trimScriptName(entry.summary);
  return plugin.source === entry.source && plugin.category === entry.category
    && (!summary || trimScriptName(plugin.summary) === summary)
    && (trimScriptName(plugin.name) === name || new RegExp(`^${escape(name)}-\\d+$`, 'u').test(trimScriptName(plugin.name)));
}

export function planScripts({ library, scripts, selectedId = null, t, uuid = () => globalThis.crypto.randomUUID() }) {
  const plugins = library.plugins;
  const ids = new Set(plugins.map(plugin => nfc(plugin.id)));
  const plan = { readOnly: !library.writable || !library.version, adds: [], identical: 0, renamed: 0,
    pinsDropped: 0, draft: null, builtins: [], selected: null, idMap: new Map(),
    skipped: scripts.skipped ?? 0, unknownCategories: scripts.unknownCategories ?? 0 };
  const add = (entry, name) => {
    const taken = ids.has(nfc(entry.id)) || BUILT_IN_IDS.has(entry.id) || !entry.id.startsWith('user.');
    const id = taken ? `user.script.${uuid().toLowerCase()}` : entry.id;
    const savedName = uniqueScriptName(name, [...plugins, ...plan.adds], t);
    if (savedName !== trimScriptName(name)) plan.renamed++;
    const summary = trimScriptName(entry.summary) || t('app.user_saved_script_placeholder', { name: savedName });
    ids.add(nfc(id));
    plan.idMap.set(entry.id, id);
    plan.adds.push({ id, name: savedName, summary, source: entry.source, kind: 'user', category: entry.category,
      isEnabled: entry.isEnabled, updatedAt: entry.updatedAt, isPinned: false, pinnedAt: null, shortcutSlot: null });
  };
  for (const entry of scripts.entries) {
    if (entry.kind === 'builtIn') {
      const current = plugins.find(plugin => plugin.id === entry.id && plugin.kind === 'builtIn');
      if (current && current.isEnabled !== entry.isEnabled) plan.builtins.push({ id: entry.id, isEnabled: entry.isEnabled });
      continue;
    }
    if (entry.id === DEFAULT_SCRIPT_ID) {
      const draft = plugins.find(plugin => plugin.id === DEFAULT_SCRIPT_ID);
      if (entry.source === DEFAULT_DRAFT_SOURCE || entry.source === draft?.source) plan.draft = { action: 'skip' };
      else if (plugins.some(plugin => plugin.kind === 'user' && plugin.source === entry.source)) plan.draft = { action: 'skip' };
      else if (draft && draft.source === DEFAULT_DRAFT_SOURCE) plan.draft = { action: 'replace', source: entry.source };
      else {
        add({ ...entry, summary: '' }, t('app.mac_import.draft_script_name'));
        plan.draft = { action: 'add' };
      }
      continue;
    }
    if (entry.wasPinned) plan.pinsDropped++;
    const existing = plugins.find(plugin => nfc(plugin.id) === nfc(entry.id));
    const match = existing && sameScript(existing, entry) ? existing
      : plugins.find(plugin => sameScript(plugin, entry)) ?? plan.adds.find(plugin => sameScript(plugin, entry));
    if (match) {
      plan.identical++;
      plan.idMap.set(entry.id, match.id);
      continue;
    }
    add(entry, entry.name || t('app.my_script'));
  }
  if (selectedId) {
    const id = plan.idMap.get(selectedId) ?? selectedId;
    const target = [...plugins, ...plan.adds].find(plugin => plugin.id === id);
    if (target && id !== library.selectedId) plan.selected = { id, name: target.name, kind: target.kind };
  }
  return plan;
}

export const scriptPlanHasWork = plan => !!(plan.adds.length || plan.draft?.action === 'replace');

// Combine the chosen parts into the full library submitted to native storage.
export function composeScripts(library, plan, { scripts = false, builtins = false, selected = false } = {}) {
  const enabled = new Map(builtins ? plan.builtins.map(({ id, isEnabled }) => [id, isEnabled]) : []);
  const next = library.plugins.map(plugin => {
    if (scripts && plan.draft?.action === 'replace' && plugin.id === DEFAULT_SCRIPT_ID) return { ...plugin, source: plan.draft.source };
    return enabled.has(plugin.id) ? { ...plugin, isEnabled: enabled.get(plugin.id) } : plugin;
  });
  const plugins = scripts ? [...next, ...plan.adds] : next;
  const selectedId = selected && plan.selected && plugins.some(plugin => plugin.id === plan.selected.id)
    ? plan.selected.id : library.selectedId;
  return { plugins, selectedId };
}

// What undo compares: content, enablement and pins, not localized labels or dates.
export function librarySignature(plugins) {
  return JSON.stringify([...plugins].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(plugin => {
    const user = plugin.kind === 'user';
    return [plugin.id, plugin.kind, plugin.isEnabled, !!plugin.isPinned, plugin.shortcutSlot ?? null,
      user ? plugin.source : '', user && plugin.id !== DEFAULT_SCRIPT_ID ? [plugin.name, plugin.summary, plugin.category] : null];
  }));
}
