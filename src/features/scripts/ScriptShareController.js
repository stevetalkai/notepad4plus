const targets = { system: 'app.share_script', email: 'app.script_share_email', openWith: 'app.script_share_open_with' };
const notices = { system: 'app.script_share_requested', email: 'app.script_share_email_requested', openWith: 'app.script_share_open_with_requested' };
const shareError = error => ({ code: typeof error?.code === 'string' ? error.code : 'scriptShareUnavailable' });

export class ScriptShareController {
  constructor({ libraryStore, platform, getLocale, getBlocked = () => false }) {
    Object.assign(this, { libraryStore, platform, getLocale, getBlocked });
    this.snapshot = { busy: false, loading: false, ready: false, targets: [], error: null, notice: null };
    this.listeners = new Set(); this.generation = 0; this.disposed = false; this.loading = null;
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish(patch) {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(listener => listener());
  }
  protected = () => !this.disposed && this.snapshot.busy;
  current(generation) { return !this.disposed && generation === this.generation; }
  connect = () => this.snapshot.ready ? Promise.resolve(true) : this.loadTargets();
  loadTargets = () => {
    if (this.disposed || this.snapshot.busy) return Promise.resolve(false);
    if (this.loading) return this.loading;
    this.loading = this.readTargets().finally(() => { this.loading = null; });
    return this.loading;
  };
  async readTargets() {
    this.publish({ loading: true, error: null });
    try {
      const raw = await this.platform.listScriptShareTargets();
      if (this.disposed) return false;
      const ids = new Set();
      if (!Array.isArray(raw)) throw { code: 'scriptShareUnavailable' };
      for (const target of raw) {
        if (!target || !Object.hasOwn(targets, target.id) || target.titleKey !== targets[target.id] || ids.has(target.id)) {
          throw { code: 'scriptShareUnavailable' };
        }
        ids.add(target.id);
      }
      this.publish({ ready: true, targets: raw.map(({ id, titleKey }) => ({ id, titleKey })) });
      return true;
    } catch (error) { this.publish({ ready: false, targets: [], error: shareError(error) }); return false; }
    finally { this.publish({ loading: false }); }
  }
  ensureInput(expected) {
    if (this.getBlocked()) throw { code: 'scriptShareUnavailable' };
    const selected = this.libraryStore.selected();
    if (selected?.kind !== 'user' || selected.id !== expected.id || selected.source !== expected.source) {
      throw { code: 'scriptShareChanged' };
    }
  }
  share = async target => {
    if (this.disposed || this.snapshot.busy || this.snapshot.loading || this.getBlocked()) return false;
    if (!this.snapshot.ready || !this.snapshot.targets.some(item => item.id === target)) {
      this.publish({ error: { code: 'scriptShareUnavailable' } }); return false;
    }
    const selected = this.libraryStore.selected();
    if (selected?.kind !== 'user') { this.publish({ error: { code: 'scriptPackageUserOnly' } }); return false; }
    const expected = { id: selected.id, source: selected.source }, generation = ++this.generation;
    this.publish({ busy: true, error: null, notice: null });
    try {
      await this.libraryStore.connect();
      if (!this.current(generation)) return false;
      this.ensureInput(expected);
      if (!await this.libraryStore.flush()) throw this.libraryStore.getSnapshot().warning ?? { code: 'scriptLibraryWrite' };
      if (!this.current(generation)) return false;
      this.ensureInput(expected);
      const { version, ready, dirty } = this.libraryStore.getSnapshot();
      if (!ready || dirty || typeof version !== 'string' || !version) throw { code: 'scriptShareChanged' };
      const response = await this.platform.shareScriptPackage({ id: expected.id, version, locale: this.getLocale(), target });
      if (!this.current(generation)) return false;
      if (!response || !['requested', 'cancelled', 'unknown'].includes(response.status)
        || typeof response.fileName !== 'string' || !response.fileName) throw { code: 'scriptShareUnavailable' };
      if (response.status === 'unknown') throw { code: 'scriptShareUnknown' };
      if (response.status === 'requested') this.publish({ notice: { localizationKey: notices[target], params: { fileName: response.fileName } } });
      return response;
    } catch (error) { if (this.current(generation)) this.publish({ error: shareError(error) }); return false; }
    finally { if (this.current(generation)) this.publish({ busy: false }); }
  };
  dispose = () => { if (this.disposed) return; this.disposed = true; this.generation++; this.listeners.clear(); };
}
