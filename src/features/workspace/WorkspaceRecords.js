// Native records keep main's order, five recent folders and unlimited favorites.
// Paths are display text here; only native record IDs can reopen saved folders.
export class WorkspaceRecords {
  constructor(platform, onChange, isDisposed) {
    this.platform = platform;
    this.onChange = onChange;
    this.isDisposed = isDisposed;
    this.records = { recent: [], favorites: [] };
    this.warning = null;
    this.reads = 0;
    this.writes = 0;
    this.generation = 0;
    this.pending = new Map();
    this.queue = Promise.resolve();
  }

  getSnapshot() {
    return { records: this.records, recordsWarning: this.warning,
      recordsLoading: this.reads > 0, recordsBusy: this.writes > 0 };
  }

  run(key, operation, write = false) {
    if (this.isDisposed()) return Promise.resolve(this.records);
    if (this.pending.has(key)) return this.pending.get(key);
    const generation = this.generation;
    if (write) this.writes += 1; else this.reads += 1;
    const promise = this.queue.then(() => this.isDisposed() ? null : operation()).then((result) => {
      if (this.isDisposed() || !result || (!write && generation !== this.generation)) return this.records;
      const copy = (entries) => Object.freeze(entries.map((entry) => Object.freeze({ ...entry })));
      this.records = Object.freeze({ recent: copy(result.recent), favorites: copy(result.favorites) });
      this.warning = result.warning ?? null;
      this.onChange();
      return this.records;
    }).catch((error) => {
      if (this.isDisposed() || (!write && generation !== this.generation)) return this.records;
      this.warning = error;
      this.onChange();
      throw error;
    }).finally(() => {
      if (this.pending.get(key) === promise) this.pending.delete(key);
      if (write) this.writes -= 1; else this.reads -= 1;
      this.onChange();
    });
    this.pending.set(key, promise);
    this.queue = promise.catch(() => {});
    this.onChange();
    return promise;
  }

  load = () => this.run(`read:${this.generation}`, () => this.platform.listWorkspaceRecords
    ? this.platform.listWorkspaceRecords() : { ...this.records, warning: null });

  refresh = () => { this.generation += 1; return this.load(); };

  toggleFavorite = (workspaceId) => this.run(`favorite:${workspaceId}`, () => {
    if (!this.platform.toggleWorkspaceFavorite) throw { code: 'desktopRequired' };
    return this.platform.toggleWorkspaceFavorite(workspaceId);
  }, true);

  clearRecent = () => this.run('clearRecent', () => {
    if (!this.platform.clearRecentWorkspaces) throw { code: 'desktopRequired' };
    return this.platform.clearRecentWorkspaces();
  }, true);
}
