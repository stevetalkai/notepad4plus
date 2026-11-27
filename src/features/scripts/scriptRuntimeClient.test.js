import test from 'node:test';
import assert from 'node:assert/strict';
import { ScriptRuntimeClient } from './scriptRuntimeClient.js';
import { deferred, completed, flushScriptTasks } from './scriptTestSupport.js';

function fixture(overrides = {}) {
  const timers = new Map(), updates = [], errors = [], cancels = [], reads = [];
  const replies = [], waits = [];
  let nextTimer = 0;
  const platform = { async startScript() { return { runId: 'run-1', state: 'starting' }; },
    async cancelScript(id) { cancels.push(id); return true; },
    readScriptResult(id) {
      reads.push(id);
      if (replies.length) { const value = replies.shift(); return value?.failure ? Promise.reject(value.failure) : Promise.resolve(value); }
      const wait = deferred(); waits.push(wait); return wait.promise;
    }, ...overrides };
  const client = new ScriptRuntimeClient(platform, { onUpdate: update => updates.push(update), onError: error => errors.push(error),
    setTimer(fn) { const id = ++nextTimer; timers.set(id, fn); return id; }, clearTimer: id => timers.delete(id) });
  return { client, timers, updates, errors, cancels, reads,
    reply(value) { const wait = waits.shift(); if (wait) value?.failure ? wait.reject(value.failure) : wait.resolve(value); else replies.push(value); },
    async tick() { await flushScriptTasks(); const entry = timers.entries().next().value; if (entry) { timers.delete(entry[0]); entry[1](); } await flushScriptTasks(); } };
}

test('client reads sequentially and only completed releases the native slot', async () => {
  const f = fixture(); const run = f.client.start({ source: 'source' }); await flushScriptTasks();
  assert.ok(f.client.active); assert.equal(f.timers.size, 1);
  await f.tick(); assert.equal(f.reads.length, 1);
  assert.equal(f.timers.size, 0); await flushScriptTasks(); assert.equal(f.reads.length, 1);
  await assert.rejects(f.client.start({}), e => e.code === 'scriptBusy');
  f.reply({ runId: 'run-1', state: 'running' }); await flushScriptTasks();
  f.reply(completed()); await f.tick();
  assert.equal((await run).state, 'completed'); assert.equal(f.client.active, null); assert.equal(f.timers.size, 0);
});

test('cancel before start returns its id stops that id and drains until completed', async () => {
  const start = deferred(); const f = fixture({ startScript: () => start.promise });
  const run = f.client.start({}); assert.equal(f.client.cancel(), true); assert.equal(f.cancels.length, 0);
  start.resolve({ runId: 'run-1', state: 'running' }); await flushScriptTasks();
  assert.deepEqual(f.cancels, ['run-1']); assert.ok(f.client.active);
  f.reply({ runId: 'run-1', state: 'stopping' }); await f.tick(); assert.ok(f.client.active);
  f.reply(completed(null, { code: 'scriptCancelled' })); await f.tick(); await run;
  assert.equal(f.client.active, null); assert.equal(f.cancels.length, 1);
});

test('cancel false is still not an exit acknowledgement', async () => {
  const f = fixture({ async cancelScript(id) { f.cancels.push(id); return false; } });
  const run = f.client.start({}); await flushScriptTasks(); f.client.cancel(); await flushScriptTasks();
  assert.ok(f.client.active); f.reply(completed()); await f.tick(); await run; assert.equal(f.client.active, null);
});

test('failed status read requests stop and cannot release until a completed read', async () => {
  const f = fixture(); const run = f.client.start({}); await flushScriptTasks();
  f.reply({ failure: { code: 'transport' } }); await f.tick();
  assert.equal(f.errors[0].code, 'transport'); assert.ok(f.client.active); assert.deepEqual(f.cancels, ['run-1']);
  f.reply(completed(null, { code: 'scriptCancelled' })); await f.tick(); await run;
  assert.equal(f.client.active, null); assert.equal(f.timers.size, 0);
});

test('malformed first reply with an id still cancels and drains that native child', async () => {
  const f = fixture({ async startScript() { return { runId: 'run-1', state: 'unknown' }; } });
  const run = f.client.start({}); await flushScriptTasks(); assert.deepEqual(f.cancels, ['run-1']);
  assert.equal(f.errors[0].code, 'scriptInvalidResult'); assert.ok(f.client.active);
  f.reply(completed(null, { code: 'scriptCancelled' })); await f.tick(); await run;
});

test('start rejection without native id releases and allows a later attempt', async () => {
  const f = fixture({ startScript: () => Promise.reject({ code: 'scriptEmpty' }) });
  await assert.rejects(f.client.start({}), e => e.code === 'scriptEmpty');
  assert.equal(f.client.active, null); assert.equal(f.timers.size, 0);
});

test('dispose cancels a late start and suppresses callbacks while safely draining', async () => {
  const start = deferred(); const f = fixture({ startScript: () => start.promise });
  const run = f.client.start({}); f.client.dispose();
  start.resolve({ runId: 'run-1', state: 'running' }); await flushScriptTasks();
  assert.deepEqual(f.cancels, ['run-1']); assert.equal(f.updates.length, 0);
  f.reply(completed()); await f.tick(); await run;
  assert.equal(f.client.active, null); assert.equal(f.timers.size, 0); assert.equal(f.updates.length, 0);
});
