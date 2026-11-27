const clipboardActions = new Set(['readClipboardText', 'writeClipboardText']);
const actionNames = new Set(['selectScript', 'setEnabled', 'setPinned', 'setShortcutSlot', 'openSaveCopy',
  'setSaveName', 'setSaveSummary', 'saveCopy', 'closeSaveCopy', 'pickPackage', 'closePackage', 'confirmPackage',
  'exportPackage', 'sharePackage', 'retryShareTargets', 'openDemo', 'retryLibrary', 'cancel', 'closePanel', 'runCurrent',
  'readClipboardText', 'writeClipboardText', 'flush', 'demo.close', 'demo.run', 'demo.selectDetail',
  'demo.openSample', 'demo.copyOriginal', 'demo.copyOutput', 'demo.fail', 'runPinnedMenu', 'runShortcut',
  'extension']);
const failure = error => ({ accepted: false, error: { code: typeof error?.code === 'string' ? error.code : 'scriptWindowUnavailable' } });

// Only the main window owns business state. Local overlays preserve edits while
// transport acknowledgements and authoritative frames arrive independently.
export class ScriptWindowClient {
  constructor(platform) {
    this.platform = platform; this.frame = null; this.queue = []; this.active = null;
    this.sources = new Map(); this.sourceBases = new Map(); this.form = new Map();
    this.listeners = new Set(); this.removers = []; this.disposed = false; this.connecting = null;
    this.error = null; this.sourceBlocked = false; this.sequence = 0;
    this.snapshot = { ready: false, revision: -1, state: null, pending: false, actionPending: false, sourceBlocked: false, error: null };
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish() {
    if (this.disposed) return;
    let state = this.frame?.state ?? null;
    if (state) {
      const panel = { ...state.panel }, local = this.sources.get(panel.selectedId);
      if (local) panel.source = local.source;
      const saveCopy = { ...state.saveCopy };
      for (const [key, draft] of this.form) saveCopy[key] = draft.value;
      state = { ...state, panel: { ...panel, saveCopy }, saveCopy };
    }
    this.snapshot = { ready: !!state, revision: this.frame?.revision ?? -1, state,
      pending: !!this.active || !!this.queue.length,
      actionPending: [this.active, ...this.queue].some(item => item && item.name !== 'setSource'
        && item.name !== '$barrier' && !clipboardActions.has(item.name)),
      sourceBlocked: this.sourceBlocked, error: this.error };
    this.listeners.forEach(listener => listener());
  }
  fail = error => { if (!this.disposed) { if (!this.sourceBlocked) this.error = failure(error).error; this.publish(); } };
  acceptFrame = frame => {
    if (this.disposed || frame === null) return false;
    if (!frame || !Number.isSafeInteger(frame.revision) || frame.revision < 0 || !frame.state?.panel
      || typeof frame.state.panel.selectedId !== 'string' || typeof frame.state.panel.source !== 'string') {
      this.fail({ code: 'scriptWindowUnavailable' }); return false;
    }
    if (this.frame && frame.revision <= this.frame.revision) return false;
    this.frame = frame;
    const { selectedId, source } = frame.state.panel;
    if (!this.sources.has(selectedId)) this.sourceBases.set(selectedId, source);
    this.reconcileOverlays(); this.publish(); return true;
  };
  reconcileOverlays() {
    if (!this.frame) return;
    const { selectedId, source } = this.frame.state.panel;
    const local = this.sources.get(selectedId);
    if (local && !local.failed && local.acked === local.source && this.frame.revision > local.sentRevision
      && source === local.source && !this.pendingSource(selectedId)) {
      this.sources.delete(selectedId); this.sourceBases.set(selectedId, source);
    }
    for (const [key, draft] of this.form) {
      if (!draft.failed && draft.acked && this.frame.revision > draft.sentRevision
        && (this.frame.state.saveCopy?.[key] === draft.value || !this.frame.state.saveCopy?.open)
        && !this.pendingForm(key)) this.form.delete(key);
    }
  }
  connect = () => {
    if (this.disposed) return Promise.resolve(false);
    if (this.connecting) return this.connecting;
    if (this.removers.length) return Promise.resolve(true);
    this.connecting = this.install().finally(() => { this.connecting = null; });
    return this.connecting;
  };
  async install() {
    const subscriptions = await Promise.allSettled([
      Promise.resolve().then(() => this.platform.onScriptWindowState(this.acceptFrame)),
      Promise.resolve().then(() => this.platform.onScriptWindowClose(() => this.action('closePanel'))),
      Promise.resolve().then(() => this.platform.onScriptWindowFlush(({ id }) => this.flushOwner(id))),
    ]);
    const removers = subscriptions.filter(item => item.status === 'fulfilled').map(item => item.value);
    if (this.disposed || subscriptions.some(item => item.status === 'rejected')) {
      removers.forEach(remove => remove());
      if (!this.disposed) this.fail({ code: 'scriptWindowUnavailable' });
      return false;
    }
    this.removers = removers;
    try { this.acceptFrame(await this.platform.readScriptWindowState()); return !this.disposed; }
    catch (error) { this.fail(error); return false; }
  }
  pendingSource(id) {
    return this.active?.name === 'setSource' && this.active.payload.id === id
      || this.queue.some(item => item.name === 'setSource' && item.payload.id === id);
  }
  pendingForm(key) { return this.active?.formKey === key || this.queue.some(item => item.formKey === key); }
  setSource = (id, source) => {
    if (this.disposed || typeof id !== 'string' || typeof source !== 'string' || !this.frame) return Promise.resolve(failure());
    const previous = this.sources.get(id);
    if (!this.sourceBases.has(id)) return Promise.resolve(failure({ code: 'scriptWindowChanged' }));
    this.sources.set(id, { source, failed: false, acked: previous?.acked, sentRevision: previous?.sentRevision ?? -1 });
    const tail = this.queue.at(-1);
    // Do not move an edit across a run/close/selection barrier.
    if (tail?.name === 'setSource' && tail.payload.id === id) {
      tail.payload.source = source;
      const result = new Promise(resolve => tail.waiters.push(resolve)); this.publish(); return result;
    }
    return this.enqueue({ name: 'setSource', payload: { id, source } });
  };
  action = (name, ...args) => this.selectedAction(this.frame?.state.panel.selectedId, name, ...args);
  selectedAction = (selectedId, name, ...args) => {
    if (!actionNames.has(name)) return Promise.resolve(failure());
    const formKey = name === 'setSaveName' ? 'name' : name === 'setSaveSummary' ? 'summary' : null;
    if (formKey) this.form.set(formKey, { value: args[0], acked: false, failed: false, sentRevision: -1 });
    return this.enqueue({ name, payload: { args, selectedId }, formKey });
  };
  enqueue(item) {
    if (this.disposed) return Promise.resolve(failure());
    const result = new Promise(resolve => { item.waiters = [resolve]; });
    item.token = ++this.sequence; this.queue.push(item); this.publish(); void this.drain(); return result;
  }
  flush = () => this.enqueue({ name: '$barrier', payload: {} });
  async flushOwner(id) {
    const result = await this.flush();
    if (this.disposed) return result;
    if (!result.accepted) {
      try { return await this.platform.sendScriptWindowAction({ name: 'flush', payload: { args: [{ id, ...result }] } }); }
      catch (error) { this.fail(error); return failure(error); }
    }
    return this.action('flush', { id, accepted: true });
  }
  async drain() {
    if (this.disposed || this.active || !this.queue.length) return;
    const item = this.queue.shift(); this.active = item;
    item.sentRevision = this.frame?.revision ?? -1;
    let result;
    try {
      if (this.sourceBlocked && item.name !== 'setSource' && !clipboardActions.has(item.name)) {
        result = failure(this.error);
      } else if (item.name === '$barrier') result = { accepted: true };
      else {
        if (item.name === 'setSource') item.payload.expectedSource = this.sourceBases.get(item.payload.id);
        result = await this.platform.sendScriptWindowAction({ name: item.name, payload: item.payload });
        if (this.disposed || this.active !== item) return;
        if (typeof result?.accepted !== 'boolean') result = failure();
        if (item.name === 'setSource' && result.accepted && (result.id !== item.payload.id || result.source !== item.payload.source)) {
          result = failure({ code: 'scriptWindowChanged' });
        }
      }
    } catch (error) { result = failure(error); }
    if (this.disposed || this.active !== item) return;
    if (item.name === 'setSource') {
      const local = this.sources.get(item.payload.id);
      if (result.accepted) {
        this.sourceBases.set(result.id, result.source);
        if (local) { local.acked = result.source; local.sentRevision = item.sentRevision; local.failed = false; }
        this.sourceBlocked = [...this.sources.values()].some(source => source.failed);
        if (!this.sourceBlocked) this.error = null;
      } else {
        if (local) local.failed = true;
        this.sourceBlocked = true; this.error = failure(result.error).error;
      }
    } else if (!result.accepted && !this.sourceBlocked) this.error = failure(result.error).error;
    else if (result.accepted && !this.sourceBlocked) this.error = null;
    if (item.formKey) {
      const draft = this.form.get(item.formKey);
      if (draft?.value === item.payload.args[0]) {
        draft.acked = result.accepted; draft.failed = !result.accepted; draft.sentRevision = item.sentRevision;
      }
    }
    this.active = null; this.reconcileOverlays(); this.publish();
    item.waiters.forEach(resolve => resolve(result)); void this.drain();
  }
  dispose = () => {
    if (this.disposed) return;
    this.disposed = true; this.removers.splice(0).forEach(remove => remove());
    for (const item of [this.active, ...this.queue]) item?.waiters.forEach(resolve => resolve(failure()));
    this.active = null; this.queue = []; this.listeners.clear();
  };
}
