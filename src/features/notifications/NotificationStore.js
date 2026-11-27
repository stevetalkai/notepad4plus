const replacementActions = new Set(['replaceOne', 'replaceAll']);

// One queue per document session. Timers are injectable so cancellation and the
// 320ms separation between messages can be tested without real waiting.
export class NotificationStore {
  constructor({ session, setTimeout: schedule = globalThis.setTimeout.bind(globalThis),
    clearTimeout: unschedule = globalThis.clearTimeout.bind(globalThis) }) {
    Object.assign(this, { session, schedule, unschedule });
    this.snapshot = { current: null }; this.queue = []; this.listeners = new Set(); this.sequence = 0;
    this.idPrefix = globalThis.crypto.randomUUID();
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  connect = () => {
    if (this.disposed || this.unsubscribeSession) return;
    this.unsubscribeSession = this.session.subscribe(() => { if (this.session.disposed) this.dispose(); });
  };
  publish = current => {
    this.snapshot = { current }; this.listeners.forEach(listener => listener());
  };
  replacementCompleted = result => {
    if (this.session.disposed) this.dispose();
    if (this.disposed || !replacementActions.has(result?.action)
      || !Number.isSafeInteger(result.replacedCount) || result.replacedCount <= 0 || result.cancelled) return null;
    return this.enqueue('app.replacement_complete_placeholder_replaced', { count: result.replacedCount });
  };
  scriptPackageCompleted = result => {
    if (this.session.disposed) this.dispose();
    if (this.disposed || !['import', 'export'].includes(result?.kind)) return null;
    const field = result.kind === 'import' ? 'name' : 'fileName';
    if (typeof result[field] !== 'string' || !result[field]) return null;
    return this.enqueue(result.kind === 'import' ? 'app.imported_script_placeholder' : 'app.exported_to_placeholder',
      { [field]: result[field] });
  };
  copiedToClipboard = () => this.notify('app.copied_to_clipboard');
  // Short result messages from feature flows; warning and error keep the same queue.
  notify = (localizationKey, params = {}, type = 'success') => {
    if (this.session.disposed) this.dispose();
    if (this.disposed || typeof localizationKey !== 'string' || !['success', 'info', 'warning', 'error'].includes(type)) return null;
    return this.enqueue(localizationKey, params, type);
  };
  enqueue(localizationKey, params, type = 'success') {
    const item = Object.freeze({ id: `${this.idPrefix}:${++this.sequence}`, type,
      localizationKey, params: Object.freeze(params) });
    if (this.snapshot.current || this.gapTimer !== undefined) this.queue.push(item);
    else this.display(item);
    return item.id;
  }
  display = item => {
    if (this.disposed || this.session.disposed) { this.dispose(); return; }
    this.dismissTimer = this.schedule(() => this.dismiss(item.id), 2800);
    this.publish(item);
  };
  dismiss = id => {
    if (this.disposed || !this.snapshot.current || id !== this.snapshot.current.id) return false;
    this.unschedule(this.dismissTimer); this.dismissTimer = undefined;
    const token = this.gapToken = {};
    this.gapTimer = this.schedule(() => {
      if (this.gapToken !== token) return;
      this.gapToken = null;
      this.gapTimer = undefined;
      if (this.disposed || this.session.disposed) { this.dispose(); return; }
      const next = this.queue.shift(); if (next) this.display(next);
    }, 320);
    this.publish(null);
    return true;
  };
  dispose = () => {
    if (this.disposed) return;
    this.disposed = true;
    if (this.dismissTimer !== undefined) this.unschedule(this.dismissTimer);
    if (this.gapTimer !== undefined) this.unschedule(this.gapTimer);
    this.dismissTimer = undefined; this.gapTimer = undefined; this.gapToken = null; this.queue = [];
    this.unsubscribeSession?.(); this.unsubscribeSession = null;
    this.snapshot = { current: null }; this.listeners.clear();
  };
}
