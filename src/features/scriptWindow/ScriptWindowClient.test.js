import test from 'node:test';
import assert from 'node:assert/strict';
import { ScriptWindowClient } from './ScriptWindowClient.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const frame = (revision, source = 'base', selectedId = 'a', saveCopy = { open: false, name: '', summary: '' }) => ({
  revision, state: { panel: { selectedId, source, open: true }, saveCopy, packages: { open: false },
    demo: { open: false }, locale: 'en' },
});
function fixture() {
  const calls = [], callbacks = {}, events = [];
  let removed = 0;
  const subscribe = key => callback => {
    callbacks[key] = callback; events.push(key);
    return Promise.resolve(() => { removed++; });
  };
  const platform = {
    onScriptWindowState: subscribe('state'), onScriptWindowClose: subscribe('close'), onScriptWindowFlush: subscribe('flush'),
    readScriptWindowState: async () => { events.push('read'); return frame(1); },
    sendScriptWindowAction: request => new Promise(resolve => calls.push({ ...request,
      payload: structuredClone(request.payload), resolve })),
  };
  const client = new ScriptWindowClient(platform);
  client.acceptFrame(frame(1));
  const sourceAck = index => calls[index].resolve({ accepted: true, id: calls[index].payload.id,
    source: calls[index].payload.source });
  return { client, calls, callbacks, events, sourceAck, removed: () => removed };
}

test('source writes are serial, adjacent pending edits coalesce, run and close stay behind their source', async () => {
  const f = fixture();
  const edits = [f.client.setSource('a', 'one'), f.client.setSource('a', 'two'), f.client.setSource('a', 'three')];
  const run = f.client.action('runCurrent'), close = f.client.action('closePanel');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].payload.expectedSource, 'base');
  f.sourceAck(0); await tick();
  assert.deepEqual(f.calls[1].payload, { id: 'a', source: 'three', expectedSource: 'one' });
  f.sourceAck(1); await tick();
  assert.equal(f.calls[2].name, 'runCurrent');
  f.calls[2].resolve({ accepted: true, value: null }); await tick();
  assert.equal(f.calls[3].name, 'closePanel');
  f.calls[3].resolve({ accepted: true });
  assert.equal((await run).accepted, true); assert.equal((await close).accepted, true);
  assert.ok((await Promise.all(edits)).every(result => result.accepted));
  f.client.dispose();
});

test('an authoritative frame cannot overwrite pending code or its expected base; ack waits for a matching newer frame', async () => {
  const f = fixture(), edit = f.client.setSource('a', 'local');
  assert.equal(f.client.acceptFrame(frame(2, 'other-window')), true);
  assert.equal(f.client.getSnapshot().state.panel.source, 'local');
  assert.equal(f.calls[0].payload.expectedSource, 'base');
  f.sourceAck(0); await edit;
  assert.equal(f.client.getSnapshot().state.panel.source, 'local');
  assert.equal(f.client.sources.has('a'), true);
  assert.equal(f.client.acceptFrame(frame(1, 'stale')), false);
  f.client.acceptFrame(frame(3, 'local'));
  assert.equal(f.client.sources.has('a'), false);
  const next = f.client.setSource('a', 'next');
  assert.equal(f.calls[1].payload.expectedSource, 'local');
  f.sourceAck(1); await next; f.client.dispose();
});

test('failed source retains text and refuses queued run/close but still permits clipboard and an explicit new edit', async () => {
  const f = fixture(), edit = f.client.setSource('a', 'unsaved');
  const run = f.client.action('runCurrent'), close = f.client.action('closePanel');
  f.calls[0].resolve({ accepted: false, error: { code: 'scriptWindowChanged' } });
  await edit; assert.equal((await run).accepted, false); assert.equal((await close).accepted, false);
  assert.equal(f.calls.length, 1); assert.equal(f.client.getSnapshot().state.panel.source, 'unsaved');
  const copied = f.client.action('writeClipboardText', { text: 'unsaved', columnBlockLineCount: null });
  assert.equal(f.calls[1].name, 'writeClipboardText');
  f.calls[1].resolve({ accepted: true }); await copied;
  assert.equal(f.client.getSnapshot().error.code, 'scriptWindowChanged');
  const retry = f.client.setSource('a', 'fixed');
  assert.equal(f.calls[2].payload.expectedSource, 'base');
  f.sourceAck(2); await retry;
  assert.equal(f.client.getSnapshot().sourceBlocked, false); f.client.dispose();
});

test('source ack with a different id or text cannot silently accept unconfirmed code', async () => {
  const f = fixture(), edit = f.client.setSource('a', 'mine');
  f.calls[0].resolve({ accepted: true, id: 'b', source: 'mine' });
  assert.equal((await edit).error.code, 'scriptWindowChanged');
  assert.equal(f.client.getSnapshot().state.panel.source, 'mine');
  assert.equal(f.client.getSnapshot().sourceBlocked, true); f.client.dispose();
});

test('listeners install before the first read; OS close waits for the source acknowledgement', async () => {
  const f = fixture(); await f.client.connect();
  assert.deepEqual(f.events, ['state', 'close', 'flush', 'read']);
  const edit = f.client.setSource('a', 'last edit'), closing = f.callbacks.close();
  assert.equal(f.calls.length, 1);
  f.sourceAck(0); await edit; await tick();
  assert.equal(f.calls[1].name, 'closePanel');
  f.calls[1].resolve({ accepted: true }); await closing;
  f.client.dispose(); assert.equal(f.removed(), 3);
});

test('owner exit flush reports source failure with the same request id instead of closing or pretending success', async () => {
  const f = fixture(), edit = f.client.setSource('a', 'not saved');
  const flushing = f.client.flushOwner('quit-7');
  f.calls[0].resolve({ accepted: false, error: { code: 'scriptWindowChanged' } });
  await edit; await tick();
  assert.deepEqual(f.calls[1].payload.args, [{ id: 'quit-7', accepted: false, error: { code: 'scriptWindowChanged' } }]);
  assert.equal(f.calls[1].name, 'flush');
  f.calls[1].resolve({ accepted: true }); await flushing;
  assert.equal(f.client.getSnapshot().sourceBlocked, true); f.client.dispose();
});

test('save-copy fields stay optimistic until ack and matching frame, then do not leak into another form', async () => {
  const f = fixture();
  f.client.acceptFrame(frame(2, 'base', 'a', { open: true, name: 'initial', summary: '' }));
  const edited = f.client.action('setSaveName', 'typed');
  f.client.acceptFrame(frame(3, 'base', 'a', { open: true, name: 'initial', summary: '' }));
  assert.equal(f.client.getSnapshot().state.saveCopy.name, 'typed');
  f.calls[0].resolve({ accepted: true }); await edited;
  assert.equal(f.client.form.has('name'), true);
  f.client.acceptFrame(frame(4, 'base', 'a', { open: false, name: '', summary: '' }));
  f.client.acceptFrame(frame(5, 'base', 'a', { open: true, name: 'new default', summary: '' }));
  assert.equal(f.client.getSnapshot().state.saveCopy.name, 'new default'); f.client.dispose();
});

test('selection-sensitive action carries its rendered selection, while source keeps its explicit previous id', async () => {
  const f = fixture(); f.client.acceptFrame(frame(2, 'second source', 'b'));
  const run = f.client.selectedAction('a', 'runCurrent');
  assert.equal(f.calls[0].payload.selectedId, 'a');
  f.calls[0].resolve({ accepted: false, error: { code: 'scriptWindowChanged' } }); await run;
  const oldSource = f.client.setSource('a', 'updated old script');
  assert.equal(f.calls[1].payload.id, 'a'); assert.equal(f.calls[1].payload.expectedSource, 'base');
  f.sourceAck(1); await oldSource; f.client.dispose();
});

test('disposal settles waiting callers, removes listeners, and ignores late ack and frames', async () => {
  const f = fixture(); await f.client.connect();
  const edit = f.client.setSource('a', 'pending'), run = f.client.action('runCurrent');
  const snapshot = f.client.getSnapshot(); f.client.dispose();
  assert.equal((await edit).accepted, false); assert.equal((await run).accepted, false);
  f.sourceAck(0); await tick();
  assert.equal(f.client.acceptFrame(frame(99, 'late')), false);
  assert.equal(f.client.getSnapshot(), snapshot); assert.equal(f.calls.length, 1); assert.equal(f.removed(), 3);
});
