import { resolveDrafts, usesDraftFile } from './draftContents.js';
import { captureOpenTabs } from './sessionRecovery.js';

function signature(session) {
  return JSON.stringify([session.activeId, ...[...session.entries.values()].map(({ metadata: m }) =>
    [m.id, m.revision, m.dirty, m.version, m.path, m.name, m.pinned, m.eol, m.encoding, m.welcome])]);
}

// Serialize writes so a slow older response cannot overwrite a newer record.
export class SessionPersistence {
  constructor(session, delay = 500) {
    this.session = session;
    this.delay = delay;
    this.queue = Promise.resolve();
    this.timer = null;
    this.lastSignature = null;
    this.disposed = false;
  }

  start() {
    this.unsubscribe = this.session.subscribe(() => this.schedule());
    this.schedule();
  }

  schedule() {
    if (this.disposed || !this.session.recoveryReady) return;
    const current = signature(this.session);
    if (current === this.lastSignature) return;
    this.lastSignature = current;
    clearTimeout(this.timer);
    const largeDraft = [...this.session.entries.values()].some(entry => entry.metadata.dirty && usesDraftFile(entry));
    this.timer = setTimeout(() => { this.timer = null; this.write(); }, largeDraft ? Math.max(3000, this.delay) : this.delay);
  }

  write() {
    if (this.disposed || !this.session.recoveryReady) return this.queue;
    const request = captureOpenTabs(this.session);
    this.queue = this.queue.then(async () => {
      try {
        const saved = resolveDrafts(request);
        await this.session.platform.saveOpenTabs(saved?.then ? await saved : saved);
        this.session.persistenceWarning = null;
      } catch (error) {
        this.session.persistenceWarning = error?.detail ?? error?.message ?? error?.code ?? String(error);
      }
      if (!this.disposed) this.session.publish();
    });
    return this.queue;
  }

  flush = () => {
    clearTimeout(this.timer);
    this.timer = null;
    this.lastSignature = signature(this.session);
    return this.write();
  };

  dispose() {
    this.disposed = true;
    this.unsubscribe?.();
    clearTimeout(this.timer);
  }
}
