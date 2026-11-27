import { prepareFile, createDocumentEntry, installDocumentEntry, disposeDocumentEntry } from './documentEntry.js';
import { convertLineEnding, saveEncoding, redecode } from './formatOperations.js';
import { togglePin, moveDocument, rememberClosed, reopenClosed, closeTabs } from './tabOperations.js';
import { refreshRecent, openRecent, clearRecent } from './recentOperations.js';
import { restoreOpenTabs, prepareQuit } from './sessionRecovery.js';
import { readDiskPreview, applyDiskPreview, reloadDiskDocument, ignoreDiskChange } from './diskOperations.js';
import { saveDocument, withAutoSavePaused } from './saveOperations.js';
import { FileNavigationHistory } from './FileNavigationHistory.js';
import { runFileRename, applyRenameDocuments } from './workspaceRenameDocuments.js';
import { closeWorkspaceTrashDocuments } from './workspaceTrashDocuments.js';
import { runWorkspaceReplace } from './workspaceReplaceDocuments.js';
import { MAX_TABS, makeTabRoom } from './tabCapacity.js';

export { MAX_TABS } from './tabCapacity.js';

// Text and undo history belong to each editor model. Snapshots contain metadata only.
export class DocumentSession {
  constructor({ createBuffer, platform, makeId = () => crypto.randomUUID(), restoring = false }) {
    this.createBuffer = createBuffer;
    this.platform = platform;
    this.makeId = makeId;
    this.entries = new Map();
    this.listeners = new Set();
    this.beforeRemoveListeners = new Set();
    this.saves = new Map();
    this.opening = new Map();
    this.saveKinds = new Map();
    this.autoSavePauseCount = 0;
    this.fileRenamePending = null;
    this.diskReads = new Set();
    this.monitorWarning = null;
    this.closed = [];
    this.navigationHistory = new FileNavigationHistory();
    this.isNavigatingFileHistory = false;
    this.recent = [];
    this.recentWarning = null;
    this.activeId = null;
    this.untitledCount = 0;
    this.restoring = restoring;
    this.recoveryReady = false;
    this.restoreWarning = null;
    this.persistenceWarning = null;
    this.disposed = false;
    this.snapshot = { documents: [], activeId: null, canNavigateBack: false, canNavigateForward: false };
  }

  subscribe = (listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  subscribeBeforeRemove = (listener) => {
    this.beforeRemoveListeners.add(listener);
    return () => this.beforeRemoveListeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  publish() {
    this.navigationHistory.retain(new Set(this.entries.keys()));
    if (!this.disposed && !this.restoring && !this.isNavigatingFileHistory && this.entries.has(this.activeId)) {
      this.navigationHistory.recordVisit(this.activeId);
    }
    this.snapshot = {
      documents: [...this.entries.values()].map(({ metadata }) => ({ ...metadata })),
      activeId: this.activeId,
      canReopen: this.closed.length > 0,
      canNavigateBack: !this.disposed && !this.restoring && this.navigationHistory.canGoBack,
      canNavigateForward: !this.disposed && !this.restoring && this.navigationHistory.canGoForward,
      recent: this.recent, recentWarning: this.recentWarning,
      restoring: this.restoring, recoveryWarning: this.restoreWarning ?? this.persistenceWarning,
      monitorWarning: this.monitorWarning,
    };
    this.listeners.forEach((listener) => listener());
  }

  add(file) {
    if (this.disposed || this.entries.has(file.id)) throw { code: 'documentChanged' };
    if (this.entries.size >= MAX_TABS) throw { code: 'tabLimit' };
    installDocumentEntry(this, createDocumentEntry(this, file));
    this.publish();
    return file.id;
  }

  newDocument({ welcome = false } = {}) {
    return this.add({ id: this.makeId(), name: `Untitled-${++this.untitledCount}`, text: '', welcome });
  }

  async createDocument(file, { replaceWelcome = false, onAccepted = () => {} } = {}) {
    if (this.disposed || this.entries.has(file.id)) throw { code: 'documentChanged' };
    const prepared = createDocumentEntry(this, file.streamBytes != null || file.draft ? await prepareFile(this, file) : file);
    const install = async () => {
      if (this.disposed || this.entries.has(file.id)) throw { code: 'documentChanged' };
      const initial = replaceWelcome && [...this.entries.values()].find(({ metadata }) =>
        metadata.welcome && !metadata.dirty && !metadata.path && !metadata.pinned);
      if (initial) this.remove(initial.metadata.id);
      else if (this.entries.size >= MAX_TABS) await makeTabRoom(this);
      if (this.disposed || this.entries.has(file.id)) throw { code: 'documentChanged' };
      installDocumentEntry(this, prepared);
      onAccepted(prepared);
      this.publish();
      return file.id;
    };
    try {
      if (!this.documentCreation && this.entries.size < MAX_TABS) return await install();
      // Concurrent replies must not both claim the single newly freed slot.
      const previous = this.documentCreation;
      const adding = (previous ?? Promise.resolve()).catch(() => {}).then(install);
      this.documentCreation = adding;
      try { return await adding; }
      finally { if (this.documentCreation === adding) this.documentCreation = null; }
    } catch (error) {
      if (this.entries.get(file.id) !== prepared) disposeDocumentEntry(prepared);
      throw error;
    }
  }

  newDocumentWithCapacity() {
    return this.createDocument({ id: this.makeId(), name: `Untitled-${++this.untitledCount}`, text: '' });
  }

  activate(id) {
    if (!this.entries.has(id)) return;
    this.activeId = id;
    this.publish();
  }

  navigateBack(options) { return this.navigateHistory('back', options); }
  navigateForward(options) { return this.navigateHistory('forward', options); }

  navigateHistory(direction, { busy = false } = {}) {
    if (busy || this.disposed || this.restoring) return false;
    const id = direction === 'back' ? this.navigationHistory.goBack() : this.navigationHistory.goForward();
    if (id === null) return false;
    this.isNavigatingFileHistory = true;
    try { this.activate(id); }
    finally { this.isNavigatingFileHistory = false; }
    return true;
  }

  startEditing(id) {
    const entry = this.entries.get(id);
    if (entry) {
      entry.metadata.welcome = false;
      this.publish();
    }
  }

  getBuffer(id) {
    return this.entries.get(id)?.buffer ?? null;
  }

  async open() {
    const result = await this.platform.openDocuments();
    const errors = await this.acceptFiles(result.documents, result.errors);
    return { errors, opened: result.documents.some((file) => this.entries.has(file.id)) };
  }

  async acceptFiles(files, previousErrors = [], options = {}) {
    const errors = [...previousErrors];
    for (const file of files) {
      if (this.disposed) {
        if (file.path) await this.platform.releaseDocument(file.id);
        throw { code: 'documentChanged' };
      }
      if (this.entries.has(file.id)) {
        this.activate(file.id);
        continue;
      }
      const existingOpen = this.opening.get(file.id);
      if (existingOpen) { await existingOpen; this.activate(file.id); continue; }
      const opening = this.createDocument(file, { ...options, replaceWelcome: true });
      this.opening.set(file.id, opening);
      try { await opening; }
      catch (error) {
        if (!this.entries.has(file.id)) await this.platform.releaseDocument(file.id);
        if (error.code === 'tabLimit') {
          errors.push({ ...error, detail: file.name });
          continue;
        }
        throw error;
      } finally { this.opening.delete(file.id); }
    }
    if (files.length) await this.refreshRecent();
    return errors;
  }

  save(id, options) {
    if (this.fileRenamePending) {
      if (options?.automatic) return Promise.resolve({ saved: false, warning: null });
      const entry = this.entries.get(id);
      return this.fileRenamePending.then(() => this.entries.get(id) === entry ? this.save(id, options) : false);
    }
    return saveDocument(this, id, options);
  }
  runFileRename(action) { return runFileRename(this, action); }
  runWorkspaceReplace(action) { return runWorkspaceReplace(this, action); }
  applyWorkspaceRenameDocuments(documents, captured) { return applyRenameDocuments(this, documents, captured); }
  closeWorkspaceTrashDocuments(captured, ids, options) { return closeWorkspaceTrashDocuments(this, captured, ids, options); }

  async approveClose(id, decide) {
    const entry = this.entries.get(id);
    if (!entry) return true;
    if (this.saves.has(id)) await this.saves.get(id);
    if (this.disposed || this.entries.get(id) !== entry) return false;
    if (!entry.metadata.dirty) return true;
    const revision = entry.metadata.revision;
    const choice = await decide({ ...entry.metadata });
    if (this.disposed || this.entries.get(id) !== entry || entry.metadata.revision !== revision) return false;
    if (choice === 'cancel') return false;
    if (choice === 'discard') return true;
    if (choice === 'save') return (await this.save(id)) && this.entries.get(id) === entry && !entry.metadata.dirty;
    return false;
  }

  convertLineEnding(id, ending) { return convertLineEnding(this, id, ending); }
  saveEncoding(id, encoding) { return saveEncoding(this, id, encoding); }
  redecode(id, encoding) { return redecode(this, id, encoding); }
  togglePin(id) { togglePin(this, id); }
  moveDocument(id, destination) { moveDocument(this, id, destination); }
  closeTabs(options, decideBatch, flushBeforeRelease) { return withAutoSavePaused(this, () => closeTabs(this, options, decideBatch, flushBeforeRelease)); }
  reopenClosed() { return reopenClosed(this); }
  refreshRecent() { return refreshRecent(this); }
  openRecent(recentId) { return openRecent(this, recentId); }
  clearRecent() { return clearRecent(this); }
  restoreOpenTabs() {
    if (!this.restoration) { this.restoring = true; this.publish(); }
    this.restoration ??= restoreOpenTabs(this);
    return this.restoration;
  }
  prepareQuit(decideBatch, flush) { return withAutoSavePaused(this, () => prepareQuit(this, decideBatch, flush)); }
  readDiskPreview(id, options) { return readDiskPreview(this, id, options); }
  applyDiskPreview(preview) { return applyDiskPreview(this, preview); }
  reloadDiskDocument(id, options) { return reloadDiskDocument(this, id, options); }
  ignoreDiskChange(id) { return ignoreDiskChange(this, id); }

  async close(id, decide, flushBeforeRelease = async () => {}, canClose = () => true) {
    return withAutoSavePaused(this, async () => {
      const entry = this.entries.get(id);
      if (!entry || this.disposed) return false;
      if (entry.metadata.pinned) throw { code: 'pinnedTab' };
      if (!(await this.approveClose(id, decide))) return false;
      if (this.entries.get(id) !== entry || entry.metadata.pinned || !canClose(entry)) return false;
      const revision = entry.metadata.revision;
      await flushBeforeRelease();
      if (this.disposed || this.entries.get(id) !== entry || entry.metadata.revision !== revision
        || entry.metadata.pinned || this.saves.has(id) || !canClose(entry)) return false;
      await this.platform.releaseDocument(id, { remember: true });
      if (this.disposed || this.entries.get(id) !== entry || entry.metadata.revision !== revision
        || entry.metadata.pinned || this.saves.has(id) || !canClose(entry)) return false;
      this.remove(id, { remember: true });
      if (!this.entries.size) this.newDocument({ welcome: true });
      return true;
    });
  }

  remove(id, { remember = false } = {}) {
    const entry = this.entries.get(id);
    if (!entry) return;
    const ids = [...this.entries.keys()];
    const index = ids.indexOf(id);
    if (remember) rememberClosed(this, entry);
    this.beforeRemoveListeners.forEach((listener) => listener(id));
    disposeDocumentEntry(entry);
    this.entries.delete(id);
    if (this.activeId === id) this.activeId = ids[index + 1] ?? ids[index - 1] ?? null;
    this.publish();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.navigationHistory.clear();
    [...this.entries.keys()].forEach((id) => this.remove(id));
    this.listeners.clear();
    this.beforeRemoveListeners.clear();
  }
}
