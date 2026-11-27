// The official worker only consumes fetch().ok/text(). HTTP and permission
// checks belong to the native loader, never to a direct webview fetch.
export function installYAMLWorkerSchemaBridge(scope, loadOfficial) {
  let port, nextId = 0;
  const pending = new Map();
  const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
  scope.fetch = (input, options = {}) => new Promise((resolve, reject) => {
    if (!port) { reject(new Error('remote-disabled')); return; }
    if (options.signal?.aborted) { reject(abortError()); return; }
    const id = ++nextId;
    const abort = () => {
      pending.delete(id); port.postMessage({ type: 'cancel', id }); reject(abortError());
    };
    options.signal?.addEventListener('abort', abort, { once: true });
    pending.set(id, { resolve, reject, signal: options.signal, abort });
    port.postMessage({ type: 'request', id, url: typeof input === 'string' ? input : String(input?.url || input) });
  });
  const initialize = async event => {
    if (event.data?.type !== 'notepad-yaml-schema-port' || port) return;
    event.stopImmediatePropagation();
    port = event.data.port;
    port.onmessage = ({ data }) => {
      const request = pending.get(data?.id);
      if (data?.type !== 'response' || !request) return;
      pending.delete(data.id); request.signal?.removeEventListener('abort', request.abort);
      if (data.error) request.reject(Object.assign(new Error(data.error.message), { name: data.error.name }));
      else request.resolve({ ok: true, text: async () => data.text });
    };
    try { await loadOfficial(); port.postMessage({ type: 'ready' }); }
    catch { port.postMessage({ type: 'failed' }); }
  };
  scope.addEventListener('message', initialize);
}
