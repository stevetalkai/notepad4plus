import test from 'node:test';
import assert from 'node:assert/strict';
import { searchFixture, scheduledSearchFixture } from './searchEngineTestSupport.js';

const paragraph = { query: 'AI CLI', mode: 'multiKeywordParagraph', matchCase: true };
const replace = { query: 'a', replaceText: 'longer', matchCase: true };
const many = 'a\n'.repeat(1003);

test('a deferred paragraph preview never searches a switched model, including switching back', (t) => {
  const fixture = scheduledSearchFixture('AI CLI'); t.after(() => fixture.dispose());
  const original = fixture.model;
  fixture.engine.preview(paragraph);
  const staleCallback = [...fixture.timers.values()][0].callback;
  fixture.setModel('AI CLI in another document');
  fixture.setModel(original);
  assert.equal(fixture.timers.size, 0);
  staleCallback();
  assert.equal(fixture.selections.length, 0);
  assert.equal(fixture.events.length, 0);
});

test('the default 120ms preview is cancelled by a subsequent search, reveal or explicit cancellation', (t) => {
  for (const cancel of [
    (fixture) => fixture.engine.findNext({ query: 'AI' }),
    (fixture) => fixture.engine.reveal({ lineNumber: 1, startColumn: 1, endColumn: 3 }),
    (fixture) => fixture.engine.cancelPending(),
  ]) {
    const fixture = scheduledSearchFixture('AI CLI'); t.after(() => fixture.dispose());
    fixture.engine.preview(paragraph);
    const callback = [...fixture.timers.values()][0].callback;
    cancel(fixture);
    const selections = fixture.selections.length, events = fixture.events.length;
    assert.equal(fixture.timers.size, 0);
    callback();
    assert.equal(fixture.selections.length, selections);
    assert.equal(fixture.events.length, events);
  }
});

test('external document permissions or identity becoming stale suppress deferred callbacks', (t) => {
  let current = true;
  const fixture = scheduledSearchFixture('AI CLI', { isCurrent: () => current });
  t.after(() => fixture.dispose());
  fixture.engine.preview(paragraph);
  current = false;
  fixture.runTimer();
  assert.equal(fixture.selections.length, 0);
  assert.equal(fixture.events.length, 0);
  fixture.engine.findNext({ query: 'AI' });
  fixture.engine.reveal({ lineNumber: 1, startColumn: 1, endColumn: 3 });
  assert.equal(fixture.events.length, 0);
  assert.equal(fixture.focusCount, 0);
});

test('external typing before paragraph preview cancels the old version and its decorations', (t) => {
  const fixture = scheduledSearchFixture('AI CLI'); t.after(() => fixture.dispose());
  fixture.engine.preview(paragraph);
  fixture.model.pushEditOperations([], [{ range: fixture.model.getFullModelRange(), text: 'changed' }], () => null);
  assert.equal(fixture.timers.size, 0);
  assert.equal(fixture.events.length, 0);
  assert.equal(fixture.model.getAllDecorations().length, 0);
});

test('batch replacement changes all 1003 matches in reverse order despite growing replacement lengths', async (t) => {
  const fixture = scheduledSearchFixture(many); t.after(() => fixture.dispose());
  const promise = fixture.engine.replaceAll(replace);
  assert.equal(fixture.model.getLineContent(1), 'a');
  assert.equal(fixture.model.getLineContent(1003), 'longer');
  let frameCount = 0;
  while (fixture.frames.size) { fixture.runFrame(); frameCount += 1; }
  assert.equal(frameCount, 4);
  assert.deepEqual(await promise, { replacedCount: 1003, cancelled: false });
  assert.equal(fixture.model.getValue(), 'longer\n'.repeat(1003));
  assert.equal(fixture.last().replacedCount, 1003);
});

test('model switching cancels queued replacement frames without modifying the next document', async (t) => {
  const fixture = scheduledSearchFixture(many); t.after(() => fixture.dispose());
  const original = fixture.model;
  const promise = fixture.engine.replaceAll(replace);
  const staleFrame = [...fixture.frames.values()][0];
  fixture.setModel('a a a');
  assert.equal(fixture.frames.size, 0);
  assert.deepEqual(await promise, { replacedCount: 250, cancelled: true });
  staleFrame();
  assert.equal(fixture.model.getValue(), 'a a a');
  assert.equal(original.getValue().match(/longer/g).length, 250);
  assert.equal(fixture.events.length, 0);
  await original.undo();
  assert.equal(original.getValue(), many);
});

test('changing the target then returning to it never resumes a partially completed replacement', async (t) => {
  const fixture = scheduledSearchFixture(many); t.after(() => fixture.dispose());
  const original = fixture.model;
  const promise = fixture.engine.replaceAll(replace);
  const staleFrame = [...fixture.frames.values()][0];
  fixture.setModel('unrelated'); fixture.setModel(original);
  staleFrame();
  assert.deepEqual(await promise, { replacedCount: 250, cancelled: true });
  assert.equal(original.getValue().match(/longer/g).length, 250);
});

test('a synchronous document switch during a model edit reports the just-applied batch accurately', async (t) => {
  const fixture = scheduledSearchFixture(many); t.after(() => fixture.dispose());
  const original = fixture.model;
  const listener = original.onDidChangeContent(() => fixture.setModel('next document'));
  t.after(() => listener.dispose());
  assert.deepEqual(await fixture.engine.replaceAll(replace), { replacedCount: 250, cancelled: true });
  assert.equal(original.getValue().match(/longer/g).length, 250);
  assert.equal(fixture.model.getValue(), 'next document');
  assert.equal(fixture.frames.size, 0);
  assert.equal(fixture.events.length, 0);
});

test('explicit cancellation retains a partial count and one undo restores the entire partial operation', async (t) => {
  const fixture = scheduledSearchFixture(many); t.after(() => fixture.dispose());
  const promise = fixture.engine.replaceAll(replace);
  fixture.runFrame();
  fixture.engine.cancelPending();
  assert.deepEqual(await promise, { replacedCount: 500, cancelled: true });
  assert.equal(fixture.frames.size, 0);
  assert.equal(fixture.events.length, 0);
  await fixture.model.undo();
  assert.equal(fixture.model.getValue(), many);
});

test('external model typing between batches cancels remaining edits and preserves user text', async (t) => {
  const fixture = scheduledSearchFixture(many); t.after(() => fixture.dispose());
  const promise = fixture.engine.replaceAll(replace);
  fixture.model.pushStackElement();
  fixture.model.pushEditOperations([], [{ range: { startLineNumber: 1, startColumn: 1,
    endLineNumber: 1, endColumn: 1 }, text: 'USER ' }], () => null);
  assert.deepEqual(await promise, { replacedCount: 250, cancelled: true });
  assert.equal(fixture.frames.size, 0);
  assert.equal(fixture.model.getLineContent(1), 'USER a');
  assert.equal(fixture.model.getValue().match(/longer/g).length, 250);
  assert.equal(fixture.events.length, 0);
});

test('a target becoming unavailable during batches is reported as cancelled, never as full success', async (t) => {
  let current = true;
  const fixture = scheduledSearchFixture(many, { isCurrent: () => current }); t.after(() => fixture.dispose());
  const promise = fixture.engine.replaceAll(replace);
  current = false;
  fixture.runFrame();
  assert.deepEqual(await promise, { replacedCount: 250, cancelled: true });
  assert.equal(fixture.model.getValue().match(/longer/g).length, 250);
  assert.equal(fixture.events.length, 0);
});

test('disposed models stop batches and settle their promise without stale result events', async (t) => {
  const fixture = scheduledSearchFixture(many); t.after(() => fixture.dispose());
  const promise = fixture.engine.replaceAll(replace);
  fixture.model.dispose();
  fixture.runFrame();
  assert.deepEqual(await promise, { replacedCount: 250, cancelled: true });
  assert.equal(fixture.events.length, 0);
});

test('disposing the engine clears its captured model decorations, timers, frames and listeners', async (t) => {
  const fixture = scheduledSearchFixture('AI CLI\n' + many); t.after(() => fixture.dispose());
  fixture.engine.preview({ ...paragraph, mode: 'multiKeywordLine' });
  assert.equal(fixture.model.getAllDecorations().length, 2);
  fixture.engine.preview(paragraph);
  assert.equal(fixture.timers.size, 1);
  fixture.engine.dispose();
  fixture.engine.dispose();
  assert.equal(fixture.timers.size, 0);
  assert.equal(fixture.model.getAllDecorations().length, 0);
  assert.equal(fixture.callbacks.model.size, 0);
  assert.equal(fixture.callbacks.dispose.size, 0);
  const count = fixture.events.length;
  fixture.engine.preview({ query: 'AI' }); fixture.engine.reveal({ lineNumber: 1, startColumn: 1 });
  await fixture.engine.replaceAll(replace);
  assert.equal(fixture.events.length, count);
  const second = scheduledSearchFixture(many); t.after(() => second.dispose());
  const promise = second.engine.replaceAll(replace);
  second.engine.dispose();
  assert.deepEqual(await promise, { replacedCount: 250, cancelled: true });
  assert.equal(second.frames.size, 0);
});

test('disposing the editor cancels its engine and prevents any future edit', async (t) => {
  const fixture = scheduledSearchFixture(many); t.after(() => fixture.dispose());
  const promise = fixture.engine.replaceAll(replace);
  fixture.disposeEditor();
  assert.deepEqual(await promise, { replacedCount: 250, cancelled: true });
  assert.equal(fixture.frames.size, 0);
  const before = fixture.model.getValue();
  fixture.engine.replaceOne(replace);
  assert.equal(fixture.model.getValue(), before);
});

test('clearing decorations after switching models removes only search decorations from the old model', (t) => {
  const fixture = searchFixture('AI CLI'); t.after(() => fixture.dispose());
  const original = fixture.model;
  const retained = original.deltaDecorations([], [{ range: { startLineNumber: 1, startColumn: 1,
    endLineNumber: 1, endColumn: 3 }, options: { className: 'unrelated-annotation' } }]);
  fixture.engine.preview({ ...paragraph, mode: 'multiKeywordLine' });
  fixture.setModel('AI CLI');
  assert.equal(original.getAllDecorations().length, 1);
  assert.equal(original.getAllDecorations()[0].id, retained[0]);
  assert.equal(fixture.model.getAllDecorations().length, 0);
});

test('synchronous selection listeners cannot make search scroll or focus the next document', (t) => {
  for (const action of ['preview', 'reveal']) {
    const fixture = searchFixture('AI CLI'); t.after(() => fixture.dispose());
    const setSelection = fixture.editor.setSelection;
    fixture.editor.setSelection = (range) => { setSelection(range); fixture.setModel('another document'); };
    if (action === 'preview') fixture.engine.preview({ query: 'AI' });
    else fixture.engine.reveal({ lineNumber: 1, startColumn: 1, endColumn: 3 });
    assert.equal(fixture.reveals.length, 0);
    assert.equal(fixture.focusCount, 0);
    assert.equal(fixture.events.length, 0);
  }
});

test('native browser timeout and animation-frame functions retain their required window receiver', async (t) => {
  const previous = globalThis.window;
  const callbacks = new Map(); let id = 0;
  const owner = {
    setTimeout(callback) { assert.equal(this, owner); callbacks.set(++id, callback); return id; },
    clearTimeout(key) { assert.equal(this, owner); callbacks.delete(key); },
    requestAnimationFrame(callback) { assert.equal(this, owner); callbacks.set(++id, callback); return id; },
    cancelAnimationFrame(key) { assert.equal(this, owner); callbacks.delete(key); },
  };
  globalThis.window = owner;
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  const fixture = searchFixture(many); t.after(() => fixture.dispose());
  fixture.engine.preview(paragraph);
  fixture.engine.cancelPending();
  const promise = fixture.engine.replaceAll(replace);
  assert.equal(callbacks.size, 1);
  fixture.engine.cancelPending();
  assert.deepEqual(await promise, { replacedCount: 250, cancelled: true });
  assert.equal(callbacks.size, 0);
});
