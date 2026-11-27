import { requestYAMLSchemaText } from './schemaRequests.js';

const bridges = new WeakMap();
const invalid = () => Object.assign(new Error('YAML worker could not be created'), { code: 'yamlSchemaUnavailable' });

// An independent port keeps schema requests out of Monaco's worker protocol.
// The worker loads the official service before returning ready; only then may
// the original facade post its ignore/createData initialization messages.
export function attachYAMLWorkerBridge(worker, { requestSchema = requestYAMLSchemaText,
  createChannel = () => new MessageChannel(), setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  if (bridges.has(worker)) return bridges.get(worker);
  const pending = new Map(), channel = createChannel();
  const terminate = worker.terminate.bind(worker);
  let finished = false, ready = false, rejectReady;
  const close = error => {
    if (finished) return;
    finished = true; clearTimer(timer);
    worker.removeEventListener('error', onError);
    pending.forEach(controller => controller.abort()); pending.clear();
    channel.port1.close();
    if (!ready) rejectReady(error || invalid());
  };
  const onError = () => { close(invalid()); terminate(); };
  const timer = setTimer(() => { close(invalid()); terminate(); }, 15000);
  const result = new Promise((resolve, reject) => {
    rejectReady = reject;
    channel.port1.onmessage = async ({ data }) => {
      if (finished) return;
      if (data?.type === 'ready') { ready = true; clearTimer(timer); resolve(worker); return; }
      if (data?.type === 'failed') { close(invalid()); terminate(); return; }
      if (data?.type === 'cancel') { pending.get(data.id)?.abort(); return; }
      if (data?.type !== 'request' || !Number.isSafeInteger(data.id) || typeof data.url !== 'string') return;
      const controller = new AbortController(); pending.set(data.id, controller);
      try {
        const schema = await requestSchema(data.url, { signal: controller.signal });
        if (!finished && !controller.signal.aborted) channel.port1.postMessage({ type: 'response', id: data.id, text: schema.text });
      } catch (error) {
        if (!finished) channel.port1.postMessage({ type: 'response', id: data.id,
          error: { name: error?.name || 'Error', message: error?.message || error?.code || 'download-failed' } });
      } finally { if (pending.get(data.id) === controller) pending.delete(data.id); }
    };
    worker.addEventListener('error', onError);
    try { worker.postMessage({ type: 'notepad-yaml-schema-port', port: channel.port2 }, [channel.port2]); }
    catch { close(invalid()); channel.port2.close(); terminate(); }
  });
  worker.terminate = () => { close(); terminate(); };
  bridges.set(worker, result);
  return result;
}
