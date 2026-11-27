import { appleScriptTime, fallbackScriptLibrary, libraryError, libraryPluginView, normalizeScriptLibrary, persistedScriptPlugin } from './scriptLibraryModels.js';
import { trimScriptName, uniqueScriptName } from './scriptPluginPresentation.js';
import { DEFAULT_SCRIPT_ID } from './scriptCatalog.js';

// Source: fixed main PluginRegistry, ScriptSelectionStore, and EditorViewModel
// user-script saves. Native storage owns default merging, access, and CAS checks.
export class ScriptLibraryStore {
  constructor(platform, { getLocale, t, setTimer = (callback, delay) => globalThis.setTimeout(callback, delay),
    clearTimer = id => globalThis.clearTimeout(id),
    now = appleScriptTime, uuid = () => globalThis.crypto.randomUUID(), saveDelay = 300 } = {}) {
    Object.assign(this, { platform, getLocale, t, setTimer, clearTimer, now, uuid, saveDelay });
    this.base = fallbackScriptLibrary(t); this.edits = new Map(); this.listeners = new Set();
    this.snapshot = { ...this.base, plugins: this.base.plugins.map(libraryPluginView),
      ready: false, loading: false, saving: false, dirty: false, error: null };
    this.queue = Promise.resolve(); this.users = 0; this.sequence = 0; this.timer = null; this.loadPromise = null;
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish(patch = {}) {
    this.snapshot = { ...this.snapshot, ...this.base, ...patch, dirty: !!this.edits.size,
      plugins: this.base.plugins.map(plugin => libraryPluginView({ ...plugin, ...this.edits.get(plugin.id) })),
      error: patch.warning === undefined ? this.base.warning : patch.warning };
    this.listeners.forEach(listener => listener());
  }
  warn(error) { this.base = { ...this.base, warning: libraryError(error) }; this.publish(); return false; }
  enqueue(task) {
    const result = this.queue.then(task, task);
    this.queue = result.catch(() => {});
    return result;
  }
  connect = () => {
    if (this.loadPromise) return this.loadPromise;
    if (this.snapshot.ready) return Promise.resolve(true);
    this.loadPromise = this.enqueue(() => this.load()).finally(() => { this.loadPromise = null; });
    return this.loadPromise;
  };
  async load() {
    this.publish({ loading: true });
    try {
      const next = normalizeScriptLibrary(await this.platform.loadScriptLibrary({ locale: this.getLocale() }));
      // Never silently overwrite an external change to the source being edited.
      const conflict = [...this.edits.keys()].some(id => {
        const old = this.base.plugins.find(plugin => plugin.id === id);
        const fresh = next.plugins.find(plugin => plugin.id === id);
        return !old || !fresh || old.source !== fresh.source && this.edits.get(id).source !== fresh.source;
      });
      if (conflict) { this.base = { ...this.base, writable: false, warning: { code: 'scriptLibraryConflict' } }; }
      else {
        this.base = next;
        for (const [id, edit] of this.edits) if (next.plugins.find(plugin => plugin.id === id)?.source === edit.source) this.edits.delete(id);
      }
      this.publish({ ready: true });
      return !conflict;
    } catch (error) { this.base = { ...this.base, writable: false }; this.warn(error); this.publish({ ready: true }); return false; }
    finally { this.publish({ loading: false }); }
  }
  retain = () => {
    this.users++; this.connect();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.users === 0) this.flush();
    };
  };
  selected() { return this.getSnapshot().plugins.find(plugin => plugin.id === this.base.selectedId); }
  setSource = value => {
    const plugin = this.selected();
    return this.setSourceFor(plugin?.id, value);
  };
  setSourceFor = (id, value, expectedSource) => {
    const plugin = this.getSnapshot().plugins.find(item => item.id === id);
    if (expectedSource !== undefined && plugin?.source !== expectedSource) return false;
    if (!this.snapshot.ready || !plugin?.editable || typeof value !== 'string' || value === plugin.source) return false;
    const original = this.base.plugins.find(item => item.id === plugin.id);
    if (value === original.source && !this.savingSources?.has(plugin.id)) this.edits.delete(plugin.id);
    else this.edits.set(plugin.id, { source: value, updatedAt: this.now(), sequence: ++this.sequence });
    this.publish(); this.schedule(); return true;
  };
  schedule() {
    this.clearTimer(this.timer);
    this.timer = this.setTimer(() => { this.timer = null; this.flush(); }, this.saveDelay);
  }
  async commit(plugins, selectedId, sentEdits = new Map(), isAllowed = () => true) {
    if (!this.base.writable) return { ok: this.warn(this.base.warning ?? { code: 'scriptLibraryReadOnly' }), committed: false };
    this.savingSources = sentEdits;
    this.publish({ saving: true });
    try {
      if (!isAllowed()) throw { code: 'scriptPackageUnavailable' };
      const next = normalizeScriptLibrary(await this.platform.saveScriptLibrary({ version: this.base.version,
        plugins: plugins.map(persistedScriptPlugin), selectedId, locale: this.getLocale() }));
      const partial = next.warning?.code === 'scriptLibrarySelectionWrite';
      if (!next.version || next.warning && !partial) return { ok: this.warn(next.warning ?? { code: 'scriptLibraryInvalidData' }), committed: false };
      // Only acknowledged source revisions leave the dirty set. Newer keystrokes
      // received while the native write was pending remain in the next batch.
      for (const [id, sent] of sentEdits) {
        if (this.edits.get(id)?.sequence === sent.sequence && next.plugins.find(plugin => plugin.id === id)?.source === sent.source) this.edits.delete(id);
      }
      const acknowledged = plugins.every(plugin => {
        const stored = next.plugins.find(item => item.id === plugin.id);
        return stored && stored.isEnabled === plugin.isEnabled && (plugin.kind === 'builtIn' || stored.source === plugin.source);
      });
      this.base = next; this.publish();
      if (!acknowledged || !partial && next.selectedId !== selectedId) this.warn({ code: 'scriptLibraryInvalidData' });
      return { ok: acknowledged && !partial && next.selectedId === selectedId, committed: true };
    } catch (error) { return { ok: this.warn(error), committed: false }; }
    finally { this.savingSources = null; this.publish({ saving: false }); }
  }
  async flushDirty(isAllowed = () => true) {
    while (this.edits.size) {
      const sent = new Map(this.edits);
      const plugins = this.base.plugins.map(plugin => ({ ...plugin, ...sent.get(plugin.id) }));
      const result = await this.commit(plugins, this.base.selectedId, sent, isAllowed);
      if (!result.ok) return false;
    }
    return true;
  }
  flush = async () => {
    this.clearTimer(this.timer); this.timer = null;
    await this.connect();
    return this.enqueue(() => this.flushDirty());
  };
  retry = async () => {
    this.clearTimer(this.timer); this.timer = null;
    await this.connect();
    return this.enqueue(async () => await this.load() && this.base.writable && this.flushDirty());
  };
  select = async id => {
    await this.connect();
    return this.enqueue(async () => {
      if (!this.base.plugins.some(plugin => plugin.id === id)) return false;
      if (!await this.flushDirty()) return false;
      if (id === this.base.selectedId) return true;
      return (await this.commit(this.base.plugins, id)).ok;
    });
  };
  setEnabled = async enabled => {
    if (typeof enabled !== 'boolean') return false;
    await this.connect();
    const id = this.base.selectedId;
    return this.enqueue(async () => {
      if (!await this.flushDirty()) return false;
      if (this.base.plugins.find(plugin => plugin.id === id)?.isEnabled === enabled) return true;
      const plugins = this.base.plugins.map(plugin => plugin.id === id ? { ...plugin, isEnabled: enabled, updatedAt: this.now() } : plugin);
      return (await this.commit(plugins, this.base.selectedId)).ok;
    });
  };
  setPinned = (value, id, isAllowed = () => true) => this.changePinning({ type: 'pin', value }, id, isAllowed);
  setShortcutSlot = (value, id, isAllowed = () => true) => this.changePinning({ type: 'slot', value }, id, isAllowed);
  async changePinning(action, id, isAllowed) {
    const valid = action.type === 'pin' ? typeof action.value === 'boolean'
      : action.value === null || Number.isInteger(action.value) && action.value >= 1 && action.value <= 9;
    if (!valid) return this.warn({ code: 'scriptLibraryInvalid' });
    if (!isAllowed()) return this.warn({ code: 'scriptLibraryUnavailable' });
    this.clearTimer(this.timer); this.timer = null;
    await this.connect();
    const targetId = id ?? this.base.selectedId;
    return this.enqueue(async () => {
      if (!isAllowed()) return this.warn({ code: 'scriptLibraryUnavailable' });
      if (!this.base.writable) return this.warn(this.base.warning ?? { code: 'scriptLibraryReadOnly' });
      if (!this.base.plugins.some(plugin => plugin.id === targetId)) return this.warn({ code: 'scriptLibraryInvalid' });
      if (!await this.flushDirty(isAllowed)) return !isAllowed() ? this.warn({ code: 'scriptLibraryUnavailable' }) : false;
      if (!isAllowed()) return this.warn({ code: 'scriptLibraryUnavailable' });
      if (!this.base.writable) return this.warn(this.base.warning ?? { code: 'scriptLibraryReadOnly' });
      const previous = this.base, original = previous.plugins.find(plugin => plugin.id === targetId);
      if (!previous.version) return this.warn({ code: 'scriptLibraryUnavailable' });
      this.publish({ saving: true });
      try {
        if (!isAllowed()) throw { code: 'scriptLibraryUnavailable' };
        const next = normalizeScriptLibrary(await this.platform.changeScriptPinning({ version: previous.version,
          id: targetId, locale: this.getLocale(), action }));
        const partial = next.warning?.code === 'scriptLibrarySelectionWrite';
        if (!next.version || next.warning && !partial) return this.warn(next.warning ?? { code: 'scriptLibraryInvalidData' });
        const stored = next.plugins.find(plugin => plugin.id === targetId);
        const pinned = stored?.isPinned && Number.isFinite(stored.pinnedAt);
        const pinTimePreserved = !original.isPinned || stored?.pinnedAt === original.pinnedAt;
        const acknowledged = action.type === 'pin'
          ? action.value ? pinned && (original.isPinned
            ? pinTimePreserved && stored.shortcutSlot === original.shortcutSlot : Number.isInteger(stored.shortcutSlot))
            : stored?.isPinned === false && stored.pinnedAt === null && stored.shortcutSlot === null
          : stored?.shortcutSlot === action.value && pinTimePreserved
            && (action.value === null ? stored.isPinned === original.isPinned : pinned);
        const noChange = action.type === 'pin' ? original.isPinned === action.value : original.shortcutSlot === action.value;
        // Native replies remain authoritative, including a committed pin whose
        // independent selection preference failed. New source edits stay local.
        this.base = next; this.publish();
        const sourcesPreserved = previous.plugins.length === next.plugins.length && previous.plugins.every(plugin => {
          const item = next.plugins.find(candidate => candidate.id === plugin.id);
          return item && item.kind === plugin.kind && item.isEnabled === plugin.isEnabled
            && (plugin.kind === 'builtIn' || item.source === plugin.source
              // Native localizes the editable draft's display fields per request.
              && (plugin.id === DEFAULT_SCRIPT_ID || item.name === plugin.name && item.summary === plugin.summary));
        });
        if (!acknowledged || !sourcesPreserved || !next.writable || next.selectedId !== previous.selectedId
          || !noChange && next.version === previous.version) return this.warn({ code: 'scriptLibraryInvalidData' });
        return true;
      } catch (error) { return this.warn(error); }
      finally { this.publish({ saving: false }); }
    });
  }
  // R14 macOS import: a confirmed snapshot to plan against, then one CAS
  // commit of the planned library. Undo replaces it only while the library
  // still matches what the import wrote (compared by the caller's signature).
  importState = async () => {
    await this.connect();
    return this.enqueue(async () => {
      if (!await this.flushDirty()) return null;
      const { plugins, selectedId, version, writable } = this.base;
      return { plugins, selectedId, version, writable };
    });
  };
  replaceForImport = async ({ plugins, selectedId, version, matches = () => true }) => {
    await this.connect();
    return this.enqueue(async () => {
      if (!await this.flushDirty()) return { ok: false, error: this.base.warning ?? { code: 'scriptLibraryUnavailable' } };
      if (version !== undefined && this.base.version !== version || !matches(this.base.plugins)) {
        return { ok: false, changed: true, error: { code: 'scriptLibraryChanged' } };
      }
      const result = await this.commit(plugins, typeof selectedId === 'function' ? selectedId(this.base.selectedId) : selectedId);
      return result.ok ? { ok: true } : { ok: false, error: this.base.warning ?? { code: 'scriptLibraryUnavailable' } };
    });
  };
  saveCopy = input => this.addUserScript({ name: input.name, summary: input.summary,
    fromSelected: true, category: 'general', requireName: true }, input);
  importPackage = input => this.addUserScript({ name: input.candidate.name, summary: input.candidate.summary,
    source: input.candidate.source, category: input.candidate.category, fromSelected: false, requireName: false }, input);
  async addUserScript(fields, { createdId = null, proposalId = null, isAllowed = () => true }) {
    await this.connect();
    return this.enqueue(async () => {
      if (!isAllowed()) throw { code: 'scriptPackageUnavailable' };
      // An uncertain commit can have written this UUID even though it returned
      // an error. The modal's own retry must reload before using the old CAS token.
      const retryWrite = !createdId && ['scriptLibraryWrite', 'scriptLibraryChanged', 'scriptLibraryUnavailable'].includes(this.base.warning?.code);
      const retrySelection = createdId && this.base.warning?.code === 'scriptLibrarySelectionWrite';
      if ((retryWrite || retrySelection) && !await this.load()) return { ok: false, proposalId, createdId };
      if (!isAllowed()) throw { code: 'scriptPackageUnavailable' };
      if (!await this.flushDirty(isAllowed)) return { ok: false, proposalId };
      if (!isAllowed()) throw { code: 'scriptPackageUnavailable' };
      const existingId = createdId ?? proposalId;
      if (createdId || existingId && this.base.plugins.some(plugin => plugin.id === existingId)) {
        const plugin = this.base.plugins.find(item => item.id === existingId);
        if (!plugin) return { ok: this.warn({ code: 'scriptLibraryInvalidData' }) };
        const result = await this.commit(this.base.plugins, existingId, new Map(), isAllowed);
        return { ...result, plugin, createdId: existingId, proposalId: existingId };
      }
      const { name, summary } = fields;
      if (typeof name !== 'string' || fields.requireName && !trimScriptName(name) || typeof summary !== 'string') return { ok: this.warn({ code: 'scriptLibraryNameRequired' }) };
      const savedName = uniqueScriptName(name, this.base.plugins, this.t), description = trimScriptName(summary);
      const id = proposalId ?? `user.script.${this.uuid().toLowerCase()}`;
      const plugin = { id, name: savedName,
        summary: description || this.t('app.user_saved_script_placeholder', { name: savedName }),
        source: fields.fromSelected ? this.selected().source : fields.source,
        kind: 'user', category: fields.category, isEnabled: true, updatedAt: this.now(), isPinned: false, pinnedAt: null, shortcutSlot: null };
      const result = await this.commit([...this.base.plugins, plugin], plugin.id, new Map(), isAllowed);
      return { ...result, plugin: result.committed ? this.base.plugins.find(item => item.id === id) : null,
        createdId: result.committed ? id : null, proposalId: id };
    });
  }
}

// Keep unsaved source and any failed write across unmount and Hot Refresh. The
// last user flushes, but a failed flush never discards the platform-owned store.
const cacheKey = Symbol.for('notePad.scriptLibraryStores');
const stores = globalThis[cacheKey] ??= new WeakMap();
export function getScriptLibraryStore(platform, options) {
  if (!stores.has(platform)) stores.set(platform, new ScriptLibraryStore(platform, options));
  return stores.get(platform);
}
