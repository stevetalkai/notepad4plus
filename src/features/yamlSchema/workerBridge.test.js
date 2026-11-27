import test from 'node:test';
import assert from 'node:assert/strict';
import { MessageChannel } from 'node:worker_threads';
import { attachYAMLWorkerBridge } from './workerBridge.js';
import { installYAMLWorkerSchemaBridge } from './workerSchemaBridge.js';

const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };

function workerFixture(loadOfficial) {
  const listeners = new Set(), scope = { addEventListener: (_type, listener) => listeners.add(listener) };
  const errorListeners = new Set();
  const messages = [], worker = {
    addEventListener(type, listener) { if (type === 'error') errorListeners.add(listener); },
    removeEventListener(type, listener) { if (type === 'error') errorListeners.delete(listener); },
    postMessage(data) {
      messages.push(data.type); worker.port = data.port;
      for (const listener of listeners) void listener({ data, stopImmediatePropagation() {} });
    },
    terminate() { worker.terminated = true; worker.port?.close(); },
  };
  installYAMLWorkerSchemaBridge(scope, loadOfficial);
  return { worker, scope, messages, fail: () => { for (const listener of errorListeners) listener(); } };
}

test('worker waits for the official service, then requests remote refs over an independent port', async t => {
  const official = deferred(), f = workerFixture(() => official.promise), requests = [];
  const ready = attachYAMLWorkerBridge(f.worker, { createChannel: () => new MessageChannel(),
    requestSchema: async (url, { signal }) => { requests.push({ url, signal }); return { text: '{"type":"object"}' }; } });
  t.after(() => f.worker.terminate());
  let initialized = false; void ready.then(() => { initialized = true; });
  await Promise.resolve(); assert.equal(initialized, false);
  official.resolve(); assert.equal(await ready, f.worker);
  const response = await f.scope.fetch('https://example.com/ref.json');
  assert.equal(response.ok, true); assert.equal(await response.text(), '{"type":"object"}');
  assert.equal(requests[0].url, 'https://example.com/ref.json');
  assert.equal(requests[0].signal.aborted, false);
  assert.deepEqual(f.messages, ['notepad-yaml-schema-port']);
});

test('worker termination cancels in-flight native requests and ends bootstrap waits', async () => {
  const f = workerFixture(async () => {}), request = deferred(), pending = deferred();
  const ready = attachYAMLWorkerBridge(f.worker, { createChannel: () => new MessageChannel(),
    requestSchema: (url, { signal }) => { request.resolve({ url, signal }); return pending.promise; } });
  await ready;
  void f.scope.fetch('https://example.com/ref.json');
  const active = await request.promise; f.worker.terminate();
  assert.equal(active.signal.aborted, true); assert.equal(f.worker.terminated, true);
  pending.resolve({ text: '{}' });

  const slow = workerFixture(() => new Promise(() => {}));
  let timeout;
  const late = attachYAMLWorkerBridge(slow.worker, { createChannel: () => new MessageChannel(),
    setTimer: callback => { timeout = callback; return 1; }, clearTimer() {} });
  timeout(); await assert.rejects(late, error => error.code === 'yamlSchemaUnavailable');
  assert.equal(slow.worker.terminated, true);
});

test('worker load errors reject readiness and terminate; later errors cancel native requests', async () => {
  const slow = workerFixture(() => new Promise(() => {}));
  const loading = attachYAMLWorkerBridge(slow.worker, { createChannel: () => new MessageChannel() });
  slow.fail();
  await assert.rejects(loading, error => error.code === 'yamlSchemaUnavailable');
  assert.equal(slow.worker.terminated, true);

  const f = workerFixture(async () => {}), requested = deferred(), pending = deferred();
  await attachYAMLWorkerBridge(f.worker, { createChannel: () => new MessageChannel(),
    requestSchema: (_, { signal }) => { requested.resolve(signal); return pending.promise; } });
  void f.scope.fetch('https://example.com/ref.json');
  const signal = await requested.promise;
  f.fail();
  assert.equal(signal.aborted, true);
  assert.equal(f.worker.terminated, true);
  pending.resolve({ text: '{}' });
});
