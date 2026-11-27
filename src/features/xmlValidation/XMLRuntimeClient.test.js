import test from 'node:test';
import assert from 'node:assert/strict';
import { XMLRuntimeClient } from './XMLRuntimeClient.js';
import { deferred, settle, status, result } from './xmlValidationTestSupport.js';

test('XML cancellation before the start reply waits for native exit and finish before releasing the session', async () => {
  const started = deferred(), exited = deferred(), finished = deferred(), calls = [];
  const request = { sessionId: 'one', requestId: '1', mode: 'syntax', text: '<root/>' };
  const client = new XMLRuntimeClient({ startXMLValidation: () => started.promise,
    cancelXMLValidation: async value => { calls.push(['cancel', value]); await exited.promise; },
    readXMLValidation: async () => status(request, 'completed', result({ valid: false, errorCode: 'cancelled' })),
    finishXMLValidation: async value => { calls.push(['finish', value]); await finished.promise; } });
  const run = client.start(request); let stopped = false;
  const cancelling = client.cancel('one').then(() => { stopped = true; });
  started.resolve(status(request, 'running')); await settle();
  assert.equal(stopped, false); assert.equal(calls.length, 1); assert.equal(calls[0][0], 'cancel');
  assert.throws(() => client.start(request)); exited.resolve(); await settle();
  assert.equal(calls.at(-1)[0], 'finish'); assert.equal(stopped, false);
  finished.resolve(); await cancelling;
  assert.equal(run.cleaned, true); assert.equal(client.runs.size, 0);
});

test('XML read failure still waits for finish when native cancellation rejects, and failed finish blocks a second run', async () => {
  const finish = deferred(), request = { sessionId: 'one', requestId: '1', mode: 'syntax', text: '<a/>' };
  const platform = { startXMLValidation: async () => status(request, 'running'),
    readXMLValidation: async () => { throw { code: 'worker_protocol' }; },
    cancelXMLValidation: async () => { throw { code: 'unavailable' }; },
    finishXMLValidation: () => finish.promise,
    releaseXMLContext: async () => {} };
  const client = new XMLRuntimeClient(platform, { sleep: async () => {} });
  const run = client.start(request); await settle(); assert.equal(run.cleaned, false);
  assert.throws(() => client.start(request)); finish.reject({ code: 'unavailable' });
  await assert.rejects(run.done, error => error.code === 'unavailable');
  assert.throws(() => client.start(request));
  await assert.rejects(client.release('one')); assert.equal(client.runs.size, 0);
});
