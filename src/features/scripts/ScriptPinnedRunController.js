import { scriptPluginName, trimScriptName } from './scriptPluginPresentation.js';

// The toolbar asks first; numbered menu entries run without this dialog.
// Hold the clicked primary document and script while the confirmation is open.
export class ScriptPinnedRunController {
  constructor({ libraryStore, prepareTarget, getBlocked, getConfirmationBlocked, onRun, onError, t }) {
    Object.assign(this, { libraryStore, prepareTarget, getBlocked, getConfirmationBlocked, onRun, onError, t });
    this.snapshot = { open: false, name: '', busy: false };
    this.listeners = new Set(); this.pending = null; this.disposed = false;
  }
  getSnapshot = () => this.snapshot;
  subscribe = callback => { this.listeners.add(callback); return () => this.listeners.delete(callback); };
  publish(patch) {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(callback => callback());
  }
  protected = () => !this.disposed && this.snapshot.open;
  matches(plugin) {
    const saved = this.pending?.plugin;
    return plugin && saved && plugin.id === saved.id && plugin.source === saved.source
      && plugin.isEnabled && plugin.isPinned;
  }
  request = id => {
    if (this.disposed || this.protected() || this.getBlocked()) return false;
    const library = this.libraryStore.getSnapshot(), plugin = library.plugins.find(item => item.id === id);
    if (!library.ready || !plugin?.isPinned || !plugin.isEnabled) return false;
    try {
      const target = this.prepareTarget();
      this.pending = { plugin, target, invalidated: false, release: null };
      this.pending.release = this.libraryStore.subscribe(() => {
        if (this.pending && !this.matches(this.libraryStore.getSnapshot().plugins.find(item => item.id === id))) this.pending.invalidated = true;
      });
      const name = scriptPluginName(plugin, this.t);
      this.publish({ open: true, name: trimScriptName(name) ? name : plugin.id });
      return true;
    } catch (error) { this.onError(error); return false; }
  };
  clear() {
    this.pending?.release?.(); this.pending?.target.dispose(); this.pending = null;
    this.publish({ open: false, name: '' });
  }
  close = () => { if (this.disposed) return false; this.clear(); return true; };
  confirm = () => {
    if (this.disposed || !this.snapshot.open || !this.pending) return null;
    const { plugin, target, invalidated } = this.pending;
    const current = this.libraryStore.getSnapshot().plugins.find(item => item.id === plugin.id);
    const blocked = this.getConfirmationBlocked();
    const valid = !invalidated && this.matches(current) && target.current();
    this.clear();
    if (blocked || !valid) { this.onError({ code: blocked ? 'scriptUnavailable' : 'scriptInputChanged' }); return null; }
    return this.onRun(plugin.id, plugin);
  };
  dispose = () => { this.clear(); this.disposed = true; this.listeners.clear(); };
}
