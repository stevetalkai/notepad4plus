import { draftContents, usesDraftFile } from './draftContents.js';
import { documentText } from './formatOperations.js';

// A renderer reload keeps the native process alive. Cache changed documents in
// that process without touching their files or the normal startup session.
export class RendererCheckpoint {
  constructor(session, { delay = 500,
    schedule = (callback, duration) => globalThis.setTimeout(callback, duration),
    unschedule = timer => globalThis.clearTimeout(timer) } = {}) {
    Object.assign(this, { session, delay, schedule, unschedule });
    this.revisions = new Map(); this.queue = Promise.resolve(); this.sequence = 0;
  }
  start() {
    if (!this.session.platform.saveRendererCheckpoint) return;
    this.unsubscribe = this.session.subscribe(this.request);
    this.request();
  }
  request = () => {
    if (this.disposed || !this.session.recoveryReady) return;
    const large = [...this.session.entries.values()].some(entry => entry.metadata.dirty && usesDraftFile(entry));
    if (this.timer && !large) return;
    if (this.timer) this.unschedule(this.timer);
    // Throttle rather than postpone indefinitely while the user keeps typing.
    this.timer = this.schedule(() => { this.timer = null; void this.write(); }, large ? Math.max(this.delay, 3000) : this.delay);
  };
  write = () => {
    const session = this.session;
    if (this.disposed || !session.recoveryReady || !session.platform.saveRendererCheckpoint) return this.queue;
    const documents = [], next = new Map();
    for (const [id, entry] of session.entries) {
      const m = entry.metadata;
      const signature = JSON.stringify([m.revision, m.path, m.version, m.name, m.pinned, m.eol, m.encoding, entry.buffer.preferredLanguage, m.welcome]);
      next.set(id, signature);
      if (this.revisions.get(id) === signature) continue;
      const contents = m.dirty && usesDraftFile(entry) ? draftContents(session, entry) : null;
      documents.push({ ...m, ...(contents ? { contents } : m.path && !m.dirty ? {} : { text: documentText(entry) }), savedText: entry.savedText,
        restoreDirty: m.dirty, preferredLanguage: entry.buffer.preferredLanguage ?? null });
    }
    const view = session.captureRendererView?.() ?? {};
    const comparison = view.comparison;
    const viewSignature = JSON.stringify({ ...view, comparison: comparison?.comparisonId ?? null });
    if (!documents.length && next.size === this.revisions.size && comparison === this.comparison
      && viewSignature === this.viewSignature && session.activeId === this.activeId) return this.queue;
    const changes = { ...view };
    if (comparison === this.comparison) delete changes.comparison;
    this.comparison = comparison; this.viewSignature = viewSignature; this.activeId = session.activeId;
    const request = { generation: session.rendererGeneration ?? 0, sequence: ++this.sequence,
      documents, order: [...next.keys()], activeId: session.activeId, view: changes };
    this.revisions = next;
    this.queue = this.queue.catch(() => {}).then(async () => {
      for (const document of documents) {
        if (document.contents) { const contents = await document.contents; delete document.contents; Object.assign(document, contents); }
      }
      return session.platform.saveRendererCheckpoint(request);
    }).catch(error => {
      this.revisions.clear(); this.viewSignature = null; this.comparison = undefined;
      session.rendererRecoveryWarning = error?.code ?? 'state';
    });
    return this.queue;
  };
  flush = () => { if (this.timer) this.unschedule(this.timer); this.timer = null; return this.write(); };
  dispose() { this.disposed = true; this.unsubscribe?.(); if (this.timer) this.unschedule(this.timer); }
}
