import { TOOLBAR_ITEMS, REQUIRED_TOOLBAR_ITEMS, ESSENTIAL_TOOLBAR_ITEMS } from './toolbarItems.js';

const KEY = 'notepad.toolbarVisibility';
const known = new Set(TOOLBAR_ITEMS.map(item => item.id));
const compactHidden = () => [...known].filter(id => !ESSENTIAL_TOOLBAR_ITEMS.has(id));
const normalize = ids => Array.isArray(ids) ? [...new Set(ids.filter(id => known.has(id) && !REQUIRED_TOOLBAR_ITEMS.has(id)))] : [];
export class ToolbarVisibilityStore {
  constructor(storage) {
    this.storage = storage; this.listeners = new Set();
    let saved;
    try { saved = JSON.parse(storage?.getItem(KEY) ?? 'null'); } catch { /* Default buttons remain visible. */ }
    this.snapshot = { hidden: normalize(saved?.hidden), previous: Array.isArray(saved?.previous) ? normalize(saved.previous) : null,
      compact: saved?.compact === true, tipSeen: saved?.tipSeen === true };
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish(patch) {
    this.snapshot = { ...this.snapshot, ...patch };
    try { this.storage?.setItem(KEY, JSON.stringify(this.snapshot)); } catch { /* Keep current session preferences. */ }
    this.listeners.forEach(listener => listener());
  }
  isVisible = (id, comparing = false) => REQUIRED_TOOLBAR_ITEMS.has(id) || comparing && id === 'compare' || !this.snapshot.hidden.includes(id);
  setVisible = (id, visible) => {
    if (!known.has(id) || REQUIRED_TOOLBAR_ITEMS.has(id)) return;
    this.publish({ hidden: normalize(visible ? this.snapshot.hidden.filter(item => item !== id) : [...this.snapshot.hidden, id]) });
  };
  compact = () => this.publish({ hidden: compactHidden(), compact: true, previous: null, tipSeen: true });
  showAll = () => this.publish({ hidden: [], previous: null, compact: false, tipSeen: true });
  toggleCompact = () => {
    if (this.snapshot.compact) this.publish({ hidden: this.snapshot.previous ?? [], previous: null, compact: false, tipSeen: true });
    else this.publish({ previous: [...this.snapshot.hidden], compact: true, tipSeen: true,
      hidden: compactHidden() });
  };
  dismissTip = () => this.publish({ tipSeen: true });
}
let shared;
export function toolbarVisibilityStore() {
  if (!shared) {
    let storage; try { storage = globalThis.localStorage; } catch { /* Restricted storage. */ }
    shared = new ToolbarVisibilityStore(storage);
  }
  return shared;
}
