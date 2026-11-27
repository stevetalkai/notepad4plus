import { DEFAULT_SCRIPT_ID, SCRIPT_PLUGINS } from './scriptCatalog.js';
import { ScriptLibraryStore } from './ScriptLibraryStore.js';
import { deferred } from './scriptTestSupport.js';

export const testTranslation = (key, params) => params?.name ? `${key}:${params.name}` : key;
export const libraryUser = (id = 'user.script.saved', source = 'function run(ctx) { return ctx.text; }', extra = {}) => ({
  id, name: 'Saved', summary: 'description', source, kind: 'user', category: 'general', updatedAt: 20,
  isEnabled: true, isPinned: false, pinnedAt: null, shortcutSlot: null, ...extra,
});
export const libraryDefaults = () => SCRIPT_PLUGINS.map(plugin => ({ id: plugin.id, name: plugin.nameKey,
  summary: plugin.summaryKey, source: plugin.source, kind: plugin.editable ? 'user' : 'builtIn', category: plugin.category,
  updatedAt: 10, isEnabled: true, isPinned: false, pinnedAt: null, shortcutSlot: null }));

// Memory storage models the native version contract, including acknowledged
// partial selection failures. No browser storage or document text is involved.
export function libraryPlatformFixture(overrides = {}) {
  const state = { plugins: libraryDefaults(), selectedId: DEFAULT_SCRIPT_ID, version: 'v1', writable: true,
    warning: null, ...overrides };
  const loads = [], saves = [], pinChanges = [], timers = new Map();
  let version = 1, timerId = 0, activeWrites = 0, maxWrites = 0;
  const controls = { onLoad: null, onSave: null, failSave: null, onPinChange: null, failPinChange: null, pinTime: 2000 };
  const response = () => structuredClone(state);
  const platform = {
    async loadScriptLibrary(request) { loads.push(request); return controls.onLoad ? controls.onLoad(request) : response(); },
    async saveScriptLibrary(request) {
      saves.push(structuredClone(request)); activeWrites++; maxWrites = Math.max(maxWrites, activeWrites);
      try {
        if (controls.failSave) throw controls.failSave;
        if (request.version !== state.version) throw { code: 'scriptLibraryChanged' };
        if (controls.onSave) return await controls.onSave(request, commit);
        return commit(request);
      } finally { activeWrites--; }
    },
    async changeScriptPinning(request) {
      pinChanges.push(structuredClone(request)); activeWrites++; maxWrites = Math.max(maxWrites, activeWrites);
      try {
        if (controls.failPinChange) throw controls.failPinChange;
        if (request.version !== state.version) throw { code: 'scriptLibraryChanged' };
        return controls.onPinChange ? await controls.onPinChange(request, commitPinChange) : commitPinChange(request);
      } finally { activeWrites--; }
    },
  };
  function commit(request, { partial = false } = {}) {
    // Generic native saves preserve confirmed pin metadata for existing records.
    state.plugins = structuredClone(request.plugins).map(plugin => {
      const previous = state.plugins.find(item => item.id === plugin.id && item.kind === plugin.kind);
      return { ...plugin, isPinned: previous?.isPinned ?? false,
        pinnedAt: previous?.pinnedAt ?? null, shortcutSlot: previous?.shortcutSlot ?? null };
    });
    state.version = `v${++version}`;
    if (!partial) state.selectedId = request.selectedId;
    state.warning = partial ? { code: 'scriptLibrarySelectionWrite' } : null;
    return response();
  }
  function commitPinChange(request, { partial = false } = {}) {
    const plugins = structuredClone(state.plugins), plugin = plugins.find(item => item.id === request.id);
    const { type, value } = request.action;
    if (!plugin || !['pin', 'slot'].includes(type) || (type === 'pin' ? typeof value !== 'boolean'
      : value !== null && (!Number.isInteger(value) || value < 1 || value > 9))) throw { code: 'scriptLibraryInvalid' };
    const clear = item => { item.isPinned = false; item.pinnedAt = null; item.shortcutSlot = null; item.updatedAt = ++controls.pinTime; };
    const pin = () => {
      if (plugin.isPinned) return;
      // Independent fixture implements the product's current native free limit.
      for (const old of plugins.filter(item => item !== plugin && item.isPinned)
        .sort((a, b) => (a.pinnedAt ?? a.updatedAt) - (b.pinnedAt ?? b.updatedAt) || (a.id < b.id ? -1 : 1))) clear(old);
      plugin.isPinned = true; plugin.pinnedAt = ++controls.pinTime; plugin.updatedAt = plugin.pinnedAt;
      const used = new Set(plugins.filter(item => item !== plugin && item.isPinned).map(item => item.shortcutSlot));
      plugin.shortcutSlot ??= Array.from({ length: 9 }, (_, index) => index + 1).find(slot => !used.has(slot));
    };
    const before = JSON.stringify(plugins);
    if (type === 'pin') { if (value) pin(); else if (plugin.isPinned) clear(plugin); }
    else {
      if (value !== null) {
        pin();
        for (const other of plugins) if (other !== plugin && other.shortcutSlot === value) {
          other.shortcutSlot = null; other.updatedAt = ++controls.pinTime;
        }
      }
      if (plugin.shortcutSlot !== value) { plugin.shortcutSlot = value; plugin.updatedAt = ++controls.pinTime; }
    }
    if (before !== JSON.stringify(plugins)) { state.plugins = plugins; state.version = `v${++version}`; }
    state.warning = partial ? { code: 'scriptLibrarySelectionWrite' } : null;
    return response();
  }
  return { platform, state, controls, saves, pinChanges, loads, timers, response, commit, commitPinChange,
    get maxWrites() { return maxWrites; },
    createStore() { return new ScriptLibraryStore(platform, { getLocale: () => 'zh-Hans', t: testTranslation,
      now: () => 123, uuid: () => `00000000-0000-4000-8000-${String(saves.length + 1).padStart(12, '0')}`,
      setTimer(callback) { const id = ++timerId; timers.set(id, callback); return id; }, clearTimer: id => timers.delete(id) }); },
    deferSave() { const wait = deferred(); controls.onSave = async (request, apply) => { await wait.promise; return apply(request); }; return wait; },
    deferPinChange() { const wait = deferred(); controls.onPinChange = async (request, apply) => { await wait.promise; return apply(request); }; return wait; },
  };
}
