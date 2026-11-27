import { diskToken, reloadDiskDocument } from './diskOperations.js';

export class ExternalMonitor {
  constructor(session, isPaused = () => false) {
    this.session = session;
    this.isPaused = isPaused;
    this.running = false;
    this.disposed = false;
  }

  start() { this.check(); this.timer = setInterval(() => this.check(), 3000); }

  async check() {
    const session = this.session;
    if (this.running || this.disposed || session.restoring || session.disposed || this.isPaused()) return;
    const entries = [...session.entries.values()].filter(({ metadata }) => metadata.path && !metadata.saving && !session.diskReads.has(metadata.id));
    if (!entries.length) return;
    this.running = true;
    const captures = new Map(entries.map((entry) => [entry.metadata.id, { entry, path: entry.metadata.path, version: entry.metadata.version }]));
    let changed = false;
    const setWarning = (entry, warning) => {
      const previous = entry.metadata.external;
      if (previous?.token !== warning?.token || previous?.kind !== warning?.kind || previous?.detail !== warning?.detail) {
        entry.metadata.external = warning;
        changed = true;
      }
    };
    try {
      const statuses = await session.platform.inspectDiskDocuments(entries.map(({ metadata }) => ({ id: metadata.id, version: metadata.version })));
      if (this.disposed || session.disposed) return;
      for (const status of statuses) {
        const captured = captures.get(status.id);
        const entry = session.entries.get(status.id);
        if (!entry || entry !== captured?.entry || entry.metadata.path !== captured.path || entry.metadata.version !== captured.version
          || entry.metadata.saving || session.diskReads.has(status.id)) continue;
        changed ||= entry.metadata.readOnly !== !!status.readOnly;
        entry.metadata.readOnly = !!status.readOnly;
        if (status.kind === 'unchanged') {
          changed ||= !!entry.metadata.external;
          entry.metadata.external = null;
          entry.ignoredDiskToken = null;
          entry.failedDiskToken = null;
          continue;
        }
        const token = diskToken(status);
        if (entry.ignoredDiskToken === token) continue;
        const warning = { ...status, token };
        if (status.kind === 'changed' && !entry.metadata.dirty && !this.isPaused() && entry.failedDiskToken !== token) {
          try { await reloadDiskDocument(session, status.id); continue; }
          catch (error) {
            if (session.entries.get(status.id) !== entry || entry.metadata.path !== captured.path || entry.metadata.version !== captured.version) continue;
            if (error.code === 'documentChanged' || error.code === 'documentBusy') setWarning(entry, warning);
            else {
              entry.failedDiskToken = token;
              setWarning(entry, { ...warning, kind: 'unreadable', detail: error.detail ?? error.message ?? error.code });
            }
          }
        } else if (entry.failedDiskToken !== token) setWarning(entry, warning);
      }
      changed ||= session.monitorWarning !== null;
      session.monitorWarning = null;
    } catch (error) {
      session.monitorWarning = error.detail ?? error.message ?? error.code ?? String(error);
      changed = true;
    } finally {
      this.running = false;
      if (changed && !this.disposed && !session.disposed) session.publish();
    }
  }

  dispose() { this.disposed = true; clearInterval(this.timer); }
}
