import { libraryError } from './scriptLibraryModels.js';
import { normalizeScriptPackage } from './scriptPackageModels.js';

// Source: fixed main's import confirmation and user-script package export.
// Native dialogs only read/choose a file; confirmed library writes remain here.
export class ScriptPackageController {
  constructor({ libraryStore, platform, getLocale, getBlocked = () => false, getConfirmationBlocked = () => false,
    onImported = () => {}, onCompleted = () => {} }) {
    Object.assign(this, { libraryStore, platform, getLocale, getBlocked, getConfirmationBlocked, onImported, onCompleted });
    this.snapshot = { busy: false, kind: null, open: false, candidate: null, saving: false,
      error: null, notice: null, createdId: null, proposalId: null };
    this.listeners = new Set(); this.disposed = false; this.generation = 0; this.externalCompletion = null;
  }
  getSnapshot = () => this.snapshot;
  subscribe = callback => { this.listeners.add(callback); return () => this.listeners.delete(callback); };
  publish(patch) {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(callback => callback());
  }
  protected = () => !this.disposed && (this.snapshot.busy || this.snapshot.open);
  unavailable() { return this.disposed || this.protected() || this.getBlocked(); }
  current(generation) { return !this.disposed && generation === this.generation; }
  pick = () => this.readImport(() => this.platform.pickScriptPackage({ locale: this.getLocale() }));
  external = (id, onFinished) => this.readImport(() => this.platform.readExternalScriptPackage(id), { id, onFinished });
  async readImport(read, external = null) {
    if (this.unavailable()) return false;
    const generation = ++this.generation;
    this.externalCompletion = external;
    this.publish({ busy: true, kind: 'import', error: null, notice: null, candidate: null, createdId: null, proposalId: null });
    try {
      const raw = await read();
      if (!this.current(generation)) return false;
      if (raw === null) { if (external) throw { code: 'externalOpenUnavailable' }; return false; }
      const candidate = normalizeScriptPackage(raw);
      this.publish({ open: true, candidate }); return true;
    } catch (error) {
      if (external) { if (this.externalCompletion === external) this.externalCompletion = null; throw error; }
      if (this.current(generation)) this.publish({ error: libraryError(error) }); return false;
    }
    finally { if (this.current(generation)) this.publish({ busy: false, kind: this.snapshot.open ? 'import' : null }); }
  }
  completeExternal(outcome, completion = this.externalCompletion) {
    if (!completion || completion.done) return;
    completion.done = true;
    if (this.externalCompletion === completion) this.externalCompletion = null;
    completion.onFinished?.(outcome);
  }
  close = () => {
    if (this.disposed || this.snapshot.busy || this.snapshot.saving) return false;
    this.generation++;
    this.publish({ open: false, kind: null, candidate: null, error: null, createdId: null, proposalId: null });
    this.completeExternal('cancelled'); return true;
  };
  confirm = async () => {
    if (this.disposed || !this.snapshot.open || this.snapshot.busy || !this.snapshot.candidate) return false;
    if (this.getConfirmationBlocked()) { this.publish({ error: { code: 'scriptPackageUnavailable' } }); return false; }
    const generation = this.generation, completion = this.externalCompletion, { candidate, createdId, proposalId } = this.snapshot;
    this.publish({ busy: true, saving: true, error: null });
    try {
      const result = await this.libraryStore.importPackage({ candidate, createdId, proposalId,
        isAllowed: () => this.current(generation) && !this.getConfirmationBlocked() });
      if (!this.current(generation)) {
        if (result.ok || result.committed === true || result.createdId && result.plugin?.id === result.createdId) {
          this.completeExternal('imported', completion);
        }
        return false;
      }
      if (!result.ok) {
        this.publish({ createdId: result.createdId ?? createdId, proposalId: result.proposalId ?? proposalId,
          error: this.libraryStore.getSnapshot().warning ?? { code: 'scriptLibraryUnavailable' } }); return false;
      }
      this.publish({ open: false, kind: null, candidate: null, createdId: null, proposalId: null,
        notice: { localizationKey: 'app.imported_script_placeholder', params: { name: result.plugin.name } } });
      this.onImported(result.plugin);
      this.onCompleted({ kind: 'import', name: result.plugin.name });
      this.completeExternal('imported', completion); return result.plugin;
    } catch (error) { if (this.current(generation)) this.publish({ error: libraryError(error) }); return false; }
    finally { if (this.current(generation)) this.publish({ busy: false, saving: false }); }
  };
  export = async () => {
    if (this.unavailable()) return false;
    const generation = ++this.generation;
    this.publish({ busy: true, kind: 'export', error: null, notice: null });
    try {
      await this.libraryStore.connect();
      if (!this.current(generation)) return false;
      if (!await this.libraryStore.flush()) throw this.libraryStore.getSnapshot().warning ?? { code: 'scriptLibraryWrite' };
      if (!this.current(generation)) return false;
      const selected = this.libraryStore.selected(), { version } = this.libraryStore.getSnapshot();
      if (selected?.kind !== 'user') throw { code: 'scriptPackageUserOnly' };
      if (!version) throw { code: 'scriptLibraryUnavailable' };
      const result = await this.platform.exportScriptPackage({ id: selected.id, version, locale: this.getLocale() });
      if (!this.current(generation) || result === null) return false;
      if (!result || typeof result.fileName !== 'string') throw { code: 'scriptPackageInvalid' };
      this.publish({ notice: { localizationKey: 'app.exported_to_placeholder', params: { fileName: result.fileName } } });
      this.onCompleted({ kind: 'export', fileName: result.fileName });
      return result;
    } catch (error) { if (this.current(generation)) this.publish({ error: libraryError(error) }); return false; }
    finally { if (this.current(generation)) this.publish({ busy: false, kind: null }); }
  };
  dispose = () => { this.disposed = true; this.generation++; this.listeners.clear(); };
}
