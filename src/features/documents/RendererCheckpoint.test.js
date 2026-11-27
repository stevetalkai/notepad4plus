import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { setup } from './documentTestSupport.js';
import { RendererCheckpoint } from './RendererCheckpoint.js';

test('checkpoint updates only changed documents and retains view changes without copying the same comparison again', async () => {
  const calls = [], f = setup({ saveRendererCheckpoint: async request => calls.push(request) });
  f.session.recoveryReady = true; f.session.rendererGeneration = 7;
  const comparison = { comparisonId: 'cmp', originalText: 'saved', modifiedText: 'current' };
  f.session.captureRendererView = () => ({ layout: 'grid', comparison });
  const cache = new RendererCheckpoint(f.session);
  await cache.write(); await cache.write();
  assert.equal(calls.length, 1); assert.equal(calls[0].generation, 7); assert.equal(calls[0].view.comparison, comparison);
  f.buffer.setValue('最新输入'); await cache.write();
  assert.equal(calls.length, 2); assert.equal(calls[1].documents[0].text, '最新输入'); assert.equal(Object.hasOwn(calls[1].view, 'comparison'), false);
  f.session.captureRendererView = () => ({ layout: 'single', comparison: null }); await cache.write();
  assert.equal(calls[2].documents.length, 0); assert.equal(calls[2].view.comparison, null);
  cache.dispose(); f.session.dispose();
});

test('slow checkpoint writes are serialized so an older page state cannot replace newer input', async () => {
  const calls = []; let finish;
  const f = setup({ saveRendererCheckpoint: request => { calls.push(request); return calls.length === 1 ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(); } });
  f.session.recoveryReady = true;
  const cache = new RendererCheckpoint(f.session);
  const first = cache.write(); await Promise.resolve(); await Promise.resolve();
  f.buffer.setValue('after'); const second = cache.write();
  assert.equal(calls.length, 1); finish(); await Promise.all([first, second]);
  assert.equal(calls.length, 2); assert.ok(calls[1].sequence > calls[0].sequence); assert.equal(calls[1].documents[0].text, 'after');
  cache.dispose(); f.session.dispose();
});

test('browser timers keep their Window receiver when scheduling and cancelling a checkpoint', async () => {
  const f = setup({ saveRendererCheckpoint: async () => {} });
  f.session.recoveryReady = true;
  const source = (await readFile(new URL('./RendererCheckpoint.js', import.meta.url), 'utf8'))
    .replace("import { draftContents, usesDraftFile } from './draftContents.js';", "")
    .replace("import { documentText } from './formatOperations.js';", '')
    .replace('export class RendererCheckpoint', 'class RendererCheckpoint');
  const result = vm.runInNewContext(`
    let scheduled = 0, cancelled = 0;
    function setTimeout() { if (this !== globalThis) throw new TypeError('Illegal invocation'); scheduled++; return 1; }
    function clearTimeout() { if (this !== globalThis) throw new TypeError('Illegal invocation'); cancelled++; }
    ${source}
    const checkpoint = new RendererCheckpoint(session);
    checkpoint.request(); checkpoint.dispose();
    [scheduled, cancelled];
  `, { session: f.session });
  assert.deepEqual([...result], [1, 1]); f.session.dispose();
});

test('comparison source IDs changed after opening workspace files are included even when the comparison ID stays the same', async () => {
  const calls = [], f = setup({ saveRendererCheckpoint: async request => calls.push(request) });
  f.session.recoveryReady = true;
  let comparison = { comparisonId: 'same', originalText: 'a', modifiedText: 'b' };
  f.session.captureRendererView = () => ({ comparison });
  const cache = new RendererCheckpoint(f.session); await cache.write();
  comparison = { ...comparison, originalId: f.id }; await cache.write();
  assert.equal(calls.length, 2); assert.equal(calls[1].view.comparison.originalId, f.id);
  cache.dispose(); f.session.dispose();
});

test('a failed native checkpoint resends comparison text and all documents on the next attempt', async () => {
  const calls = [], f = setup({ saveRendererCheckpoint: async request => { calls.push(request); if (calls.length === 1) throw { code: 'state' }; } });
  f.session.recoveryReady = true;
  f.session.captureRendererView = () => ({ comparison });
  const comparison = { comparisonId: 'same', originalText: 'a', modifiedText: 'b' };
  const cache = new RendererCheckpoint(f.session); await cache.write(); await cache.write();
  assert.equal(calls.length, 2); assert.equal(calls[1].documents.length, 1); assert.equal(calls[1].view.comparison, comparison);
  cache.dispose(); f.session.dispose();
});

test('renderer restoration preserves dirty file text against its saved baseline and restores document IDs', async () => {
  const f = setup({ takeRendererRecovery: async () => ({ generation: 3, snapshot: {
    documents: [{ id: 'file', name: 'note.txt', path: '/note.txt', text: 'unsaved', savedText: 'saved', restoreDirty: true, version: 'v1' }],
    activeId: 'file', view: { layout: 'grid' },
  } }) });
  await f.session.restoreOpenTabs();
  const entry = f.session.entries.get('file');
  assert.equal(entry.buffer.getValue(), 'unsaved'); assert.equal(entry.metadata.dirty, true);
  assert.equal(entry.metadata.version, 'v1'); assert.equal(f.session.rendererViewState.layout, 'grid');
  entry.buffer.undoTo('saved', entry.savedVersion); assert.equal(entry.metadata.dirty, false);
  f.session.dispose();
});
