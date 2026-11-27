import { performScriptWindowAction } from './scriptWindowActions.js';

export class ScriptWindowHost {
  constructor({ platform, getScripts, getFrame, onError }) {
    Object.assign(this, { platform, getScripts, getFrame, onError });
    this.snapshot = { active: false, opening: false, error: null };
    this.listeners = new Set(); this.unsubscribers = []; this.disposed = false;
    this.connecting = null; this.opening = null; this.publishing = null; this.pendingFrame = null;
    this.quitWaiter = null;
    this.generation = null; this.closedWhileOpening = new Set();
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish(patch) {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(listener => listener());
  }
  connect = () => {
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      for (const register of [
        () => this.platform.onScriptWindowAction(event => void this.receive(event)),
        () => this.platform.onScriptWindowClosed(generation => this.closed(generation)),
        () => this.platform.onScriptWindowMainQuit(() => this.onMainQuit?.()),
      ]) {
        const remove = await register();
        if (this.disposed) remove(); else this.unsubscribers.push(remove);
      }
    })();
    return this.connecting;
  };
  open = () => {
    if (this.disposed) return Promise.resolve(false);
    if (this.opening) return this.opening;
    this.opening = (async () => {
      this.publish({ opening: true, error: null });
      try {
        await this.connect(); if (this.disposed) return false;
        this.generation = await this.platform.openScriptWindow(); if (this.disposed) return false;
        if (this.closedWhileOpening.has(this.generation)) return false;
        this.publish({ active: true }); await this.sendFrame(); return true;
      } catch (error) { this.publish({ error }); this.onError?.(error); return false; }
      finally {
        if (this.closedWhileOpening.has(this.generation)) this.closed();
        this.closedWhileOpening.clear(); this.publish({ opening: false });
      }
    })().finally(() => { this.opening = null; });
    return this.opening;
  };
  sendFrame = () => {
    if (this.disposed || !this.snapshot.active) return Promise.resolve();
    this.pendingFrame = this.getFrame();
    if (this.publishing) return this.publishing;
    this.publishing = (async () => {
      while (this.pendingFrame && !this.disposed && this.snapshot.active) {
        const frame = this.pendingFrame; this.pendingFrame = null;
        await this.platform.publishScriptWindowState(frame);
      }
    })().catch(error => { if (!this.disposed) this.onError?.(error); })
      .finally(() => { this.publishing = null; });
    return this.publishing;
  };
  async receive(event) {
    if (this.disposed || !event || typeof event.id !== 'string') return;
    let result;
    try {
      result = await performScriptWindowAction({ scripts: this.getScripts(), platform: this.platform,
        request: event.request, close: this.close, quit: () => this.onMainQuit?.(),
        flushReply: (id, reply) => this.finishQuitFlush(id, reply) });
    } catch (error) { result = { accepted: false, error: { code: error?.code ?? 'scriptWindowUnavailable' } }; }
    if (this.disposed) return;
    const { afterReply, ...reply } = result;
    try {
      await this.platform.finishScriptWindowAction(event.id, reply);
      await this.sendFrame();
      if (afterReply) await afterReply();
    } catch (error) { if (!this.disposed) this.onError?.(error); }
  }
  close = async () => {
    if (this.disposed) return;
    await this.platform.closeScriptWindow(); this.closed();
  };
  requestClose = async () => {
    await this.prepareQuit();
    await this.close();
  };
  closed(generation) {
    if (this.disposed) return;
    if (generation) {
      if (this.snapshot.opening) { this.closedWhileOpening.add(generation); return; }
      if (generation !== this.generation) return;
    }
    this.generation = null;
    this.pendingFrame = null;
    this.publish({ active: false }); this.getScripts().actions.hidePanel();
    this.finishQuitFlush(this.quitWaiter?.id, { accepted: false, error: { code: 'scriptWindowUnavailable' } });
  }
  finishQuitFlush(id, result) {
    if (!id || this.quitWaiter?.id !== id) return;
    const pending = this.quitWaiter; this.quitWaiter = null; clearTimeout(pending.timer);
    result.accepted ? pending.resolve(true) : pending.reject(result.error);
  }
  prepareQuit = async () => {
    if (!this.snapshot.active) return true;
    if (this.quitWaiter) return this.quitWaiter.promise;
    const id = crypto.randomUUID();
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    const timer = setTimeout(() => this.finishQuitFlush(id,
      { accepted: false, error: { code: 'scriptWindowUnavailable' } }), 15000);
    this.quitWaiter = { id, resolve, reject, promise, timer };
    try { await this.platform.flushScriptWindow(id); }
    catch (error) { this.finishQuitFlush(id, { accepted: false, error }); }
    return promise;
  };
  dispose = () => {
    if (this.disposed) return;
    this.finishQuitFlush(this.quitWaiter?.id, { accepted: false, error: { code: 'scriptWindowUnavailable' } });
    this.disposed = true; this.unsubscribers.splice(0).forEach(remove => remove()); this.listeners.clear();
  };
}
