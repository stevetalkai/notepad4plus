// Each comparison owns a worker. Cancelling terminates its CPU work immediately;
// a late worker message cannot publish a different document's preview.
export class TextDiffClient {
  constructor({ createWorker = () => new Worker(new URL('./textDiff.worker.js', import.meta.url), { type: 'module' }) } = {}) {
    this.createWorker = createWorker; this.active = null; this.disposed = false;
  }
  compute(original, modified, options = {}) {
    if (this.disposed) return Promise.reject({ code: 'scriptDiffFailed' });
    this.cancel();
    return new Promise((resolve, reject) => {
      const record = { worker: null, reject };
      this.active = record;
      const finish = (error, result) => {
        if (this.active !== record) return;
        this.active = null;
        record.worker?.terminate();
        if (error) reject(error); else resolve(result);
      };
      try {
        record.worker = this.createWorker();
        record.worker.onmessage = event => {
          const reply = event.data;
          if (reply?.error || !Array.isArray(reply?.rows) || !reply?.summary || !Array.isArray(reply?.pairedRows)) {
            finish({ code: 'scriptDiffFailed' }); return;
          }
          finish(null, reply);
        };
        record.worker.onerror = event => { event.preventDefault?.(); finish({ code: 'scriptDiffFailed' }); };
        record.worker.onmessageerror = () => finish({ code: 'scriptDiffFailed' });
        record.worker.postMessage({ original, modified, options });
      } catch { finish({ code: 'scriptDiffFailed' }); }
    });
  }
  cancel() {
    const record = this.active;
    if (!record) return false;
    this.active = null; record.worker?.terminate(); record.reject({ code: 'scriptCancelled' });
    return true;
  }
  dispose() { this.disposed = true; this.cancel(); }
}
