import { primaryStructuredPreviewEntry } from './previewTarget.js';

// Source: fixed main de52d696 EditorViewModel.swift:7490-7540, 9374-9399.
// One window preference, retained across supported tab changes, never stored on a model.
export class StructuredPreviewController {
  constructor(session, findEntry = primaryStructuredPreviewEntry) {
    this.session = session;
    this.findEntry = findEntry;
    this.listeners = new Set();
    this.enabled = false;
    this.knownEntries = new Map();
    this.snapshot = { enabled: false, available: false, documentId: null };
  }
  subscribe = callback => { this.listeners.add(callback); return () => this.listeners.delete(callback); };
  getSnapshot = () => this.snapshot;
  connect = () => {
    if (this.disposed || this.removeSession) return;
    this.removeSession = this.session.subscribe(this.reconcile);
    this.reconcile();
  };
  reconcile = () => {
    if (this.disposed) return;
    const { session } = this;
    const entry = this.findEntry(session);
    const previous = this.knownEntries.get(session.activeId);
    // New/restored files and Save As use main's automatic preview preference.
    if (!session.restoring && entry && (!previous || previous.entry !== entry || previous.path !== entry.metadata.path)) this.enabled = true;
    if (!session.restoring && !entry) this.enabled = false;
    if (!session.restoring) this.knownEntries = new Map([...session.entries].map(([id, value]) => [id, { entry: value, path: value.metadata.path }]));
    const next = { enabled: this.enabled, available: !!entry, documentId: entry ? session.activeId : null };
    if (Object.keys(next).every(key => Object.is(next[key], this.snapshot[key]))) return;
    this.snapshot = next;
    this.listeners.forEach(callback => callback());
  };
  toggle = id => {
    if (this.disposed || !this.findEntry(this.session, id ?? this.session.activeId)) return false;
    if (id && id !== this.session.activeId) {
      this.session.activate(id);
      this.enabled = true;
    } else this.enabled = !this.enabled;
    this.reconcile();
    return true;
  };
  open = id => {
    if (this.disposed || !this.findEntry(this.session, id ?? this.session.activeId)) return false;
    if (id && id !== this.session.activeId) this.session.activate(id);
    this.enabled = true; this.reconcile(); return true;
  };
  close = () => { if (!this.disposed) { this.enabled = false; this.reconcile(); } };
  dispose = () => {
    if (this.disposed) return;
    this.disposed = true;
    this.removeSession?.(); this.listeners.clear(); this.knownEntries.clear();
  };
}
