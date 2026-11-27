// The preview page is served natively from an opaque context: the current
// editor text at the document's own name, other paths from its folder only.
// The frame never shares this window's origin, so it cannot call native commands.
import { isHTMLPreviewEntry } from './htmlPreviewTarget.js';

const SOURCE_DELAY = 150;
const DOCUMENT_DELAY = 250;
const initial = () => ({ enabled: false, documentId: null, source: '', url: null, srcDoc: null, error: null });

export class HTMLPreviewController {
  constructor({ session, split, platform = session.platform, onClose,
    setTimer = (callback, delay) => setTimeout(callback, delay), clearTimer = id => clearTimeout(id) }) {
    Object.assign(this, { session, split: split.controller ?? split, platform, onClose, setTimer, clearTimer });
    this.snapshot = initial(); this.listeners = new Set(); this.ticket = 0; this.enabled = false;
  }
  getSnapshot = () => this.snapshot;
  subscribe = callback => { this.listeners.add(callback); return () => this.listeners.delete(callback); };
  publish = patch => {
    if (this.disposed || Object.keys(patch).every(key => Object.is(this.snapshot[key], patch[key]))) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(callback => callback());
  };
  connect = () => {
    if (this.connected || this.disposed) return;
    this.connected = true; this.removeSession = this.session.subscribe(this.reconcile); this.reconcile();
  };
  setEnabled = value => { if (this.enabled !== !!value) { this.enabled = !!value; this.reconcile(); } };
  close = () => this.onClose?.();

  target() {
    if (!this.enabled || this.disposed || this.session.disposed || this.session.restoring) return null;
    const entry = this.session.entries.get(this.session.activeId);
    return isHTMLPreviewEntry(entry) ? { documentId: this.session.activeId, entry, model: entry.buffer, path: entry.metadata.path ?? null } : null;
  }

  reconcile = () => {
    if (this.disposed) return;
    const target = this.target(), current = this.context;
    if (current && target && current.entry === target.entry && current.model === target.model && current.path === target.path) return;
    this.release();
    if (!target) { this.publish(initial()); return; }
    const ticket = ++this.ticket;
    this.context = { ...target, ticket, id: null, html: null };
    this.modelListener = target.model.onDidChangeContent?.(() => this.scheduleSource());
    this.publish({ ...initial(), enabled: true, documentId: target.documentId, source: target.model.getValue() });
    if (typeof this.platform?.openHTMLPreview !== 'function') return;
    Promise.resolve(this.platform.openHTMLPreview({ documentId: target.path ? target.documentId : null })).then(opened => {
      if (this.context?.ticket !== ticket) { void this.platform.closeHTMLPreview({ contextId: opened.contextId }).catch(() => {}); return; }
      Object.assign(this.context, { id: opened.contextId, url: opened.url });
      if (this.context.html !== null) this.scheduleDocument(0);
    }).catch(error => {
      if (this.context?.ticket !== ticket) return;
      // Browser development has no native preview server: fall back to a
      // sandboxed srcdoc without the folder's relative resources.
      if (error?.code === 'desktopRequired') { this.context.fallback = true; this.scheduleDocument(0); } else this.publish({ error });
    });
  };

  release() {
    this.ticket++;
    this.modelListener?.dispose?.(); this.modelListener = null;
    for (const timer of [this.sourceTimer, this.documentTimer]) if (timer !== undefined) this.clearTimer(timer);
    this.sourceTimer = this.documentTimer = undefined;
    const id = this.context?.id;
    this.context = null;
    if (id) void this.platform.closeHTMLPreview({ contextId: id }).catch(() => {});
  }

  scheduleSource() {
    if (this.sourceTimer !== undefined) this.clearTimer(this.sourceTimer);
    this.sourceTimer = this.setTimer(() => {
      this.sourceTimer = undefined;
      const context = this.context;
      if (context && !context.model.isDisposed?.()) this.publish({ source: context.model.getValue() });
    }, SOURCE_DELAY);
  }

  /** The device preview supplies the page (plain or with locator/error bridges). */
  publishDocument = html => {
    const context = this.context;
    if (!context || context.html === html) return;
    context.html = html;
    this.scheduleDocument(DOCUMENT_DELAY);
  };

  scheduleDocument(delay) {
    if (this.documentTimer !== undefined) this.clearTimer(this.documentTimer);
    this.documentTimer = this.setTimer(() => { this.documentTimer = undefined; void this.sendDocument(); }, delay);
  }

  async sendDocument() {
    const context = this.context;
    if (!context || context.html === null) return;
    if (context.fallback) { this.publish({ srcDoc: context.html, url: null }); return; }
    if (!context.id) return;
    const html = context.html;
    try {
      const { revision } = await this.platform.updateHTMLPreview({ contextId: context.id, html });
      if (this.context === context && context.html === html) this.publish({ url: `${context.url}?v=${revision}`, error: null });
    } catch (error) { if (this.context === context) this.publish({ error }); }
  }

  dispose = () => {
    if (this.disposed) return;
    this.release(); this.removeSession?.(); this.disposed = true; this.listeners.clear();
  };
}
