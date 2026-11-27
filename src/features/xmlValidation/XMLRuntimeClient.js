import { acceptXMLStatus } from './xmlValidationState.js';

// A request remains owned until finish has waited for the actual native process.
// In particular, cancellation before start replies cannot abandon its run ID.
export class XMLRuntimeClient {
  constructor(platform, { sleep = ms => new Promise(resolve => globalThis.setTimeout(resolve, ms)), pollDelay = 30 } = {}) {
    Object.assign(this, { platform, sleep, pollDelay }); this.runs = new Map();
  }
  start(request) {
    if (this.runs.has(request.sessionId)) throw { code: 'worker_protocol' };
    const run = { request, runId: null, cancelled: false, cleaned: false };
    this.runs.set(request.sessionId, run);
    run.done = this.execute(run);
    // The controller may invalidate a pending request before it subscribes.
    run.done.catch(() => {});
    return run;
  }
  async execute(run) {
    const request = run.request;
    let completed = false;
    try {
      const first = await this.platform.startXMLValidation(request);
      // Retain an opaque ID even when the remainder of the reply is invalid.
      if (first?.sessionId === request.sessionId && typeof first.runId === 'string' && first.runId) run.runId = first.runId;
      let status = acceptXMLStatus(first, request);
      run.runId = status.runId;
      for (;;) {
        if (run.cancelled && status.phase !== 'completed' && !run.cancelSent) {
          run.cancelSent = true;
          await this.platform.cancelXMLValidation({ sessionId: request.sessionId, runId: run.runId });
          status = acceptXMLStatus(await this.platform.readXMLValidation({ sessionId: request.sessionId, runId: run.runId }), request, run.runId);
        }
        if (status.phase === 'completed') { completed = true; return status.result; }
        await this.sleep(this.pollDelay);
        status = acceptXMLStatus(await this.platform.readXMLValidation({ sessionId: request.sessionId, runId: run.runId }), request, run.runId);
      }
    } finally {
      if (run.runId) {
        if (!completed) {
          // finish is also a native wait, so it is still required if cancel fails.
          try { await this.platform.cancelXMLValidation({ sessionId: request.sessionId, runId: run.runId }); }
          catch { /* The following finish must succeed before this session can run again. */ }
        }
        await this.platform.finishXMLValidation({ sessionId: request.sessionId, runId: run.runId });
      }
      run.cleaned = true;
      if (this.runs.get(request.sessionId) === run) this.runs.delete(request.sessionId);
    }
  }
  async cancel(sessionId) {
    const run = this.runs.get(sessionId);
    if (!run) return;
    run.cancelled = true;
    try { await run.done; }
    catch (error) { if (!run.cleaned) throw error; }
  }
  async release(sessionId) {
    try { await this.cancel(sessionId); }
    finally {
      // Context release is itself a native wait, including a failed finish.
      await this.platform.releaseXMLContext({ sessionId });
      this.runs.delete(sessionId);
    }
  }
}
