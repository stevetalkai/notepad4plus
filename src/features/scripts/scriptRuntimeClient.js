// ScriptExecutions returns completed only after the child and pipes are reaped.
// A requested cancellation must never release its slot before that acknowledgement.
const states = new Set(['starting', 'running', 'stopping', 'completed']);
export const scriptError = error => ({ code: typeof error?.code === 'string' ? error.code : 'scriptUnavailable',
  ...(typeof error?.message === 'string' ? { message: error.message } : {}),
  // Only an actual JS execution error is useful draft debugging detail. Native
  // quota/process messages remain mapped by their localized application code.
  ...(error?.code === 'scriptExecution' && typeof error.message === 'string' ? { detail: error.message } : {}) });

function acceptUpdate(update, runId) {
  if (!update || typeof update.runId !== 'string' || !update.runId || !states.has(update.state)
    || runId && update.runId !== runId) throw { code: 'scriptInvalidResult' };
  return update;
}

export class ScriptRuntimeClient {
  constructor(platform, { onUpdate = () => {}, onError = () => {}, pollInterval = 25,
    setTimer = (callback, delay) => globalThis.setTimeout(callback, delay),
    clearTimer = id => globalThis.clearTimeout(id) } = {}) {
    Object.assign(this, { platform, onUpdate, onError, pollInterval, setTimer, clearTimer });
    this.active = null; this.disposed = false;
  }
  emitError(error) { if (!this.disposed) this.onError(scriptError(error)); }
  emit(update) { if (!this.disposed) this.onUpdate(update); }
  wait(record) {
    return new Promise(resolve => {
      record.wake = () => {
        if (!record.wake) return;
        this.clearTimer(record.timer); record.timer = null; record.wake = null; resolve();
      };
      record.timer = this.setTimer(record.wake, this.pollInterval);
    });
  }
  requestCancel(record) {
    if (!record.runId || record.cancelSent || record.cancelPending) return record.cancelPending;
    // Keep reading even when cancellation returns false: the result may already
    // be complete, but only a completed reply can confirm that to this client.
    record.cancelPending = Promise.resolve().then(() => this.platform.cancelScript(record.runId)).then(() => {
      record.cancelSent = true;
    }).catch(error => this.emitError(error)).finally(() => { record.cancelPending = null; });
    return record.cancelPending;
  }
  cancel() {
    const record = this.active;
    if (!record) return false;
    record.cancelRequested = true;
    this.requestCancel(record); record.wake?.();
    return true;
  }
  async start(request) {
    if (this.active) throw { code: 'scriptBusy' };
    if (this.disposed) throw { code: 'scriptUnavailable' };
    const record = { runId: null, cancelRequested: false, cancelSent: false, cancelPending: null,
      timer: null, wake: null };
    this.active = record;
    try {
      let update = await this.platform.startScript(request);
      // Preserve a returned native identity even when its surrounding reply is
      // malformed, so that the already-started child can still be stopped.
      if (typeof update?.runId === 'string' && update.runId) record.runId = update.runId;
      try { update = acceptUpdate(update, record.runId); }
      catch (error) {
        if (!record.runId) throw error;
        this.emitError(error); record.cancelRequested = true;
        update = { runId: record.runId, state: 'stopping' };
      }
      this.emit(update);
      for (;;) {
        if (record.cancelRequested) await this.requestCancel(record);
        if (update.state === 'completed') return update;
        await this.wait(record);
        try {
          update = acceptUpdate(await this.platform.readScriptResult(record.runId), record.runId);
          this.emit(update);
        } catch (error) {
          // A failed status read is not proof that the child exited. Request a
          // stop and retry; do not let the UI start another job in the meantime.
          this.emitError(error); record.cancelRequested = true;
          update = { runId: record.runId, state: 'stopping' };
        }
      }
    } finally {
      record.wake?.();
      if (this.active === record) this.active = null;
    }
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true; this.cancel();
    // An active run drains silently until completed. It then clears its final
    // timer and releases the record; callbacks cannot reach a disposed UI.
  }
}
