export const AUTO_SAVE_INTERVALS = Object.freeze([0, 10, 30, 60, 300]);
export const DEFAULT_AUTO_SAVE_INTERVAL = 30;

export function autoSaveInterval(value) {
  return AUTO_SAVE_INTERVALS.includes(value) ? value : DEFAULT_AUTO_SAVE_INTERVAL;
}

function warning(error, metadata) {
  return { code: error?.code ?? 'autoSave', detail: error?.detail ?? error?.message ?? String(error),
    documentId: metadata?.id ?? null, name: metadata?.name ?? null };
}

export class AutoSaveCoordinator {
  constructor(session, { interval = DEFAULT_AUTO_SAVE_INTERVAL,
    setTimer = (callback, delay) => globalThis.setTimeout(callback, delay),
    clearTimer = (id) => globalThis.clearTimeout(id) } = {}) {
    this.session = session;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.interval = autoSaveInterval(interval);
    this.timer = null;
    this.generation = 0;
    this.started = false;
    this.disposed = false;
    this.running = false;
    this.listeners = new Set();
    this.snapshot = { enabled: this.interval > 0, interval: this.interval, running: false, status: null, warning: null };
  }

  subscribe = (listener) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getSnapshot = () => this.snapshot;

  publish(update = {}) {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, enabled: this.interval > 0, interval: this.interval, running: this.running, ...update };
    this.listeners.forEach((listener) => listener());
  }

  start() {
    if (this.started && !this.disposed) return;
    this.started = true;
    this.disposed = false;
    this.generation += 1;
    this.schedule(this.interval * 1000);
    this.publish();
  }

  setInterval(value) {
    const interval = autoSaveInterval(value);
    if (interval === this.interval) return;
    this.interval = interval;
    this.generation += 1;
    this.cancelTimer();
    this.schedule(interval * 1000);
    this.publish();
  }

  cancelTimer() {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  schedule(delay) {
    if (!this.started || this.disposed || this.session.disposed || this.interval === 0) return;
    this.cancelTimer();
    const generation = this.generation;
    this.timer = this.setTimer(async () => {
      if (generation !== this.generation || this.disposed || !this.started) return;
      this.timer = null;
      const deferred = await this.run();
      if (generation === this.generation) this.schedule(deferred ? 1000 : this.interval * 1000);
    }, delay);
  }

  async run() {
    const session = this.session;
    if (this.disposed || session.disposed || this.interval === 0) return false;
    if (this.running || session.restoring || session.autoSavePauseCount || session.saves.size) return true;
    this.running = true;
    const generation = this.generation;
    const current = () => !this.disposed && !session.disposed && generation === this.generation && this.interval > 0;
    const warnings = [];
    let status = this.snapshot.status, deferred = false, hasDraft = false;
    const failDraft = (error) => {
      warnings.push(warning(error));
      if (status?.kind === 'draftSaved') status = null;
    };
    this.publish();
    try {
      const ids = [...session.entries.keys()];
      for (const id of ids) {
        if (!current()) break;
        if (session.autoSavePauseCount || session.saves.size) { deferred = true; break; }
        const entry = session.entries.get(id);
        const metadata = entry?.metadata;
        if (!metadata?.dirty || metadata.readOnlyInEditor) continue;
        if (!metadata.path) { hasDraft = true; continue; }
        if (session.diskReads.has(id)) { deferred = true; continue; }
        try {
          const result = await session.save(id, { automatic: true });
          if (!current() || session.entries.get(id) !== entry) continue;
          if (!result.saved) { deferred = true; continue; }
          if (result.warning) warnings.push(warning(result.warning, metadata));
          if (session.activeId === id) status = { kind: 'saved', documentId: id, name: metadata.name, revision: result.revision };
        } catch (error) {
          if (!current() || session.entries.get(id) !== entry) continue;
          if (error?.code === 'saveBusy' || error?.code === 'documentBusy') deferred = true;
          else {
            warnings.push(warning(error, metadata));
            if (status?.documentId === id) status = null;
          }
        }
      }
      if (hasDraft && current() && !session.autoSavePauseCount && !session.saves.size) {
        const active = session.entries.get(session.activeId);
        const revision = active?.metadata.revision;
        if (session.recoveryReady && session.flushRecovery) {
          try {
            await session.flushRecovery();
            if (current()) {
              if (session.persistenceWarning) failDraft({ code: 'session', detail: session.persistenceWarning });
              else if (active && session.activeId === active.metadata.id && session.entries.get(active.metadata.id) === active
                && !active.metadata.path && active.metadata.dirty) {
                status = { kind: 'draftSaved', documentId: active.metadata.id, name: active.metadata.name, revision };
              }
            }
          } catch (error) { if (current()) failDraft(error); }
        } else {
          failDraft({ code: 'session', detail: session.restoreWarning ?? 'session recovery is not ready' });
        }
      }
      if (current()) this.publish({ status,
        warning: warnings.length ? { ...warnings[0], count: warnings.length } : null });
    } finally {
      this.running = false;
      this.publish();
    }
    return deferred;
  }

  dispose() {
    this.disposed = true;
    this.started = false;
    this.generation += 1;
    this.cancelTimer();
  }
}
