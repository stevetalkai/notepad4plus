import test from 'node:test';
import assert from 'node:assert/strict';
import { AutoSaveCoordinator } from '../documents/AutoSaveCoordinator.js';
import { searchControllerFixture, deferred, flushSearchMicrotasks } from './searchControllerTestSupport.js';

const source = (text, extra = {}) => ({ id: 'source', name: 'source.txt', text, ...extra });
const repeated = 'a\n'.repeat(1003);
const setup = (t, options) => { const fixture = searchControllerFixture(options); t.after(() => fixture.dispose()); return fixture; };

test('permission changing synchronously inside replace current cancels that operation but permits a fresh search', t => {
  const f = setup(t, { documents: [source('a a')] }); f.open();
  let changed = false;
  const unsubscribe = f.session.subscribe(() => {
    if (changed || !f.entry.metadata.revision) return;
    changed = true; f.entry.metadata.readOnlyInEditor = true; f.session.publish();
  });
  t.after(unsubscribe);
  f.controller.replaceCurrent();
  assert.equal(f.model.getValue(), 'X a');
  f.entry.metadata.readOnlyInEditor = false; f.session.publish();
  f.open(); f.controller.next();
  assert.equal(f.controller.snapshot.summary.totalMatches, 1);
  f.controller.replaceCurrent();
  assert.equal(f.model.getValue(), 'X X');
});

test('real session content publications preserve the engine through all 1003 replacements and one undo', async (t) => {
  const f = setup(t, { documents: [source(repeated)] }); f.open();
  const lease = f.controller.lease;
  const result = f.controller.replaceAll();
  assert.equal(f.controller.snapshot.busy, true);
  assert.equal(f.session.autoSavePauseCount, 1);
  assert.equal(f.model.getValue().match(/X/g).length, 250);
  assert.equal(f.primary.getRawOptions().readOnly, true);
  assert.equal(f.runFrames(), 4);
  assert.deepEqual(await result, { replacedCount: 1003, cancelled: false });
  assert.equal(f.controller.lease, lease);
  assert.equal(f.engines.length, 1);
  assert.equal(f.session.autoSavePauseCount, 0);
  assert.equal(f.controller.snapshot.busy, false);
  assert.equal(f.controller.snapshot.open, false);
  assert.equal(f.controller.snapshot.summary.replacedCount, 1003);
  assert.equal(f.entry.metadata.dirty, true);
  await f.model.undo();
  assert.equal(f.model.getValue(), repeated);
  assert.equal(f.entry.metadata.dirty, false);
  await f.model.redo();
  assert.equal(f.model.getValue(), 'X\n'.repeat(1003));
});

test('2003 actual matches retain a 2000-row snapshot and source state without moving the caret', (t) => {
  const text = Array.from({ length: 2003 }, (_, index) => `line${index}: a`).join('\n');
  const f = setup(t, { documents: [source(text, { pinned: true })] }); f.open();
  const selection = f.primary.getSelection(), revision = f.entry.metadata.revision;
  f.controller.findAll();
  assert.equal(f.controller.snapshot.results.totalMatches, 2003);
  assert.equal(f.controller.snapshot.results.matches.length, 2000);
  assert.equal(f.controller.snapshot.results.isTruncated, true);
  assert.equal(f.controller.snapshot.open, false);
  assert.deepEqual(f.primary.getSelection(), selection);
  assert.equal(f.model.getValue(), text);
  assert.equal(f.entry.metadata.revision, revision);
  assert.equal(f.entry.metadata.pinned, true);
  assert.equal(f.entry.metadata.dirty, false);
});

test('preview after external editing waits until the engine cancellation listener has completed', async (t) => {
  const f = setup(t, { documents: [source('a a')] }); f.open();
  assert.equal(f.controller.snapshot.summary.totalMatches, 2);
  f.model.pushEditOperations([], [{ range: f.model.getFullModelRange(), text: 'a a a' }], () => null);
  assert.equal(f.controller.snapshot.summary.totalMatches, 2);
  await flushSearchMicrotasks();
  assert.equal(f.controller.snapshot.summary.totalMatches, 3);
  assert.equal(f.engines.length, 1);
});

test('auto save attempts defer while batch replacement is unfinished and resume only after completion', async (t) => {
  const saves = [];
  const f = setup(t, { documents: [source(repeated, { path: '/generated/source.txt', version: 'v1' })],
    platform: { async autoSaveDocument(request) {
      saves.push(request); return { document: { path: '/generated/source.txt', name: 'source.txt',
        encoding: 'utf-8', bom: false, version: 'v2' }, warning: null };
    }, listRecentDocuments: async () => [] } });
  const autoSave = new AutoSaveCoordinator(f.session); t.after(() => autoSave.dispose());
  f.open(); const result = f.controller.replaceAll();
  assert.equal(await autoSave.run(), true);
  assert.equal(saves.length, 0);
  f.runFrames(); await result;
  assert.equal(await autoSave.run(), false);
  assert.equal(saves.length, 1);
  assert.equal(saves[0].text, 'X\n'.repeat(1003));
  assert.equal(f.entry.metadata.dirty, false);
});

for (const [kind, begin, end] of [
  ['editor read-only', f => { f.entry.metadata.readOnlyInEditor = true; }, f => { f.entry.metadata.readOnlyInEditor = false; }],
  ['metadata saving', f => { f.entry.metadata.saving = true; }, f => { f.entry.metadata.saving = false; }],
  ['pending save', f => f.session.saves.set('source', Promise.resolve()), f => f.session.saves.delete('source')],
  ['disk read', f => f.session.diskReads.add('source'), f => f.session.diskReads.delete('source')],
]) {
  test(`${kind} entering and leaving during a batch permanently cancels that batch`, async (t) => {
    const f = setup(t, { documents: [source(repeated)] }); f.open();
    const result = f.controller.replaceAll(), staleFrame = [...f.frames.values()][0];
    begin(f); f.session.publish(); end(f); f.session.publish();
    assert.equal(f.frames.size, 0);
    staleFrame();
    assert.deepEqual(await result, { replacedCount: 250, cancelled: true });
    assert.equal(f.model.getValue().match(/X/g).length, 250);
    assert.equal(f.session.autoSavePauseCount, 0);
    assert.notEqual(f.controller.snapshot.summary.replacedCount, 1003);
    await f.model.undo(); assert.equal(f.model.getValue(), repeated);
    // Permission restoration admits a fresh action but cannot revive the old frames.
    f.open(); const next = f.controller.replaceAll(); f.runFrames();
    assert.deepEqual(await next, { replacedCount: 1003, cancelled: false });
  });
}

test('closing the search panel cancels pending frames, retains the actual count and restores one undo', async (t) => {
  const f = setup(t, { documents: [source(repeated)] }); f.open();
  const result = f.controller.replaceAll(); f.runFrame(); f.controller.closePanel();
  assert.deepEqual(await result, { replacedCount: 500, cancelled: true });
  assert.equal(f.frames.size, 0);
  assert.equal(f.controller.snapshot.open, false);
  assert.equal(f.session.autoSavePauseCount, 0);
  await f.model.undo(); assert.equal(f.model.getValue(), repeated);
});

test('external typing between replacement batches preserves user input and cancels remaining edits', async (t) => {
  const f = setup(t, { documents: [source(repeated)] }); f.open();
  const result = f.controller.replaceAll();
  f.model.pushStackElement();
  f.model.pushEditOperations([], [{ range: { startLineNumber: 1, startColumn: 1,
    endLineNumber: 1, endColumn: 1 }, text: 'USER ' }], () => null);
  assert.deepEqual(await result, { replacedCount: 250, cancelled: true });
  assert.equal(f.frames.size, 0);
  assert.equal(f.model.getLineContent(1), 'USER a');
  assert.equal(f.model.getValue().match(/X/g).length, 250);
  assert.equal(f.session.autoSavePauseCount, 0);
});

test('switching documents and returning cannot revive old replacement frames', async (t) => {
  const f = setup(t, { documents: [source(repeated), { id: 'other', name: 'other.txt', text: 'a a' }] });
  f.open(); const result = f.controller.replaceAll(), staleFrame = [...f.frames.values()][0];
  const lease = f.controller.lease;
  f.session.activate('other'); f.session.activate('source');
  staleFrame();
  assert.deepEqual(await result, { replacedCount: 250, cancelled: true });
  assert.notEqual(f.controller.lease, lease);
  assert.equal(f.session.getBuffer('other').getValue(), 'a a');
  assert.equal(f.model.getValue().match(/X/g).length, 250);
  assert.equal(f.frames.size, 0);
});

test('a paragraph preview timer from a former document cannot survive a target round trip', async (t) => {
  const f = setup(t, { documents: [source('AI tools\nCLI agents'),
    { id: 'other', name: 'other.txt', text: 'AI CLI' }] });
  f.open('AI CLI'); f.controller.selectMatchMode('multiKeywordParagraph');
  const staleTimer = [...f.timers.values()][0].callback;
  f.session.activate('other'); f.session.activate('source');
  assert.equal(f.timers.size, 0); staleTimer();
  assert.equal(f.primary.getSelection(), null);
  assert.equal(f.controller.snapshot.summary.totalMatches, 0);
  await flushSearchMicrotasks();
  assert.equal(f.timers.size, 1); f.runTimer();
  assert.equal(f.controller.snapshot.summary.totalMatches, 1);
  assert.equal(f.primary.getSelection().startLineNumber, 1);
});

test('switching a split editor focus and returning cancels the former target and uses the focused model', async (t) => {
  const f = setup(t, { documents: [source(repeated), { id: 'other', name: 'other.txt', text: 'beta beta' }] });
  f.split.open('other'); f.split.onFocus('primary'); f.open();
  const result = f.controller.replaceAll(), staleFrame = [...f.frames.values()][0];
  f.split.onFocus('secondary'); f.split.onFocus('primary'); staleFrame();
  assert.deepEqual(await result, { replacedCount: 250, cancelled: true });
  assert.equal(f.session.getBuffer('other').getValue(), 'beta beta');
  f.split.onFocus('secondary'); f.controller.openSearch(); f.controller.setQuery('beta');
  f.controller.findAll();
  assert.equal(f.controller.snapshot.results.totalMatches, 2);
  assert.equal(f.controller.lease.target.role, 'secondary');
  f.controller.selectResult(f.controller.snapshot.results.matches[1]);
  assert.equal(f.secondary.getSelection().startColumn, 6);
  assert.equal(f.model.getValue().match(/X/g).length, 250);
});

test('an invalid regular expression after an earlier result keeps the input panel open', (t) => {
  const f = setup(t, { documents: [source('a a')] }); f.open(); f.controller.findAll();
  const results = f.controller.snapshot.results;
  f.controller.openSearch(); f.controller.setRegex(true); f.controller.setQuery('['); f.controller.findAll();
  assert.equal(f.controller.snapshot.open, true);
  assert.equal(f.controller.snapshot.results, results);
  assert.equal(f.controller.snapshot.error.localizationKey, 'app.search_error_placeholder');
  assert.match(f.controller.snapshot.error.params.detail, /regular expression/i);
  assert.equal(f.model.getValue(), 'a a');
});

test('result copy retains the fixed main snapshot even when later text is edited in the same document', async (t) => {
  const f = setup(t, { documents: [source('a first\na second')] }); f.open(); f.controller.findAll();
  const results = f.controller.snapshot.results;
  f.model.pushEditOperations([], [{ range: f.model.getFullModelRange(), text: 'new content' }], () => null);
  assert.equal(f.controller.snapshot.results, results);
  assert.equal(await f.controller.copyAll(), true);
  assert.deepEqual(f.clipboardWrites[0], { text: 'a first\na second', columnBlockLineCount: null });
  assert.equal(f.model.getValue(), 'new content');
});

test('result copying handles clipboard failure without changing source text', async (t) => {
  const f = setup(t, { documents: [source('a first')], platform: {
    writeClipboardText: async () => { throw { code: 'clipboardWrite', detail: 'generated failure' }; },
  } }); f.open(); f.controller.findAll();
  assert.equal(await f.controller.copyAll(), false);
  assert.equal(f.controller.snapshot.error.localizationKey, 'app.search_error_placeholder');
  assert.equal(f.model.getValue(), 'a first');
});

test('a late clipboard completion after a target round trip never reports success on the new request', async (t) => {
  const pending = deferred();
  const f = setup(t, { documents: [source('a first'), { id: 'other', name: 'other.txt', text: 'other' }],
    platform: { writeClipboardText: () => pending.promise } }); f.open(); f.controller.findAll();
  const copy = f.controller.copyAll();
  f.session.activate('other'); f.session.activate('source');
  const notice = f.controller.snapshot.notice;
  pending.resolve(); assert.equal(await copy, false);
  assert.equal(f.controller.snapshot.notice, notice);
});

test('closing results while a clipboard operation is pending invalidates only its completion notice', async (t) => {
  const pending = deferred();
  const f = setup(t, { documents: [source('a first')], platform: { writeClipboardText: () => pending.promise } });
  f.open(); f.controller.findAll(); const copy = f.controller.copyAll(); f.controller.closeResults();
  pending.resolve(); assert.equal(await copy, false);
  assert.equal(f.controller.snapshot.results, null);
});

test('a late clipboard rejection after switching targets does not overwrite the current error or notice', async (t) => {
  const pending = deferred();
  const f = setup(t, { documents: [source('a first'), { id: 'other', name: 'other.txt', text: 'other' }],
    platform: { writeClipboardText: () => pending.promise } });
  f.open(); f.controller.findAll(); const copy = f.controller.copyAll();
  f.session.activate('other');
  const before = f.controller.snapshot;
  pending.reject({ code: 'clipboardWrite', detail: 'late generated failure' });
  assert.equal(await copy, false);
  assert.equal(f.controller.snapshot.error, before.error);
  assert.equal(f.controller.snapshot.notice, before.notice);
});

test('results from multiple matches on one line preserve duplicate line text when copied', async (t) => {
  const f = setup(t, { documents: [source('a a')] }); f.open(); f.controller.findAll();
  assert.equal(await f.controller.copyAll(), true);
  assert.deepEqual(f.clipboardWrites[0], { text: 'a a\na a', columnBlockLineCount: null });
  assert.equal(await f.controller.copyResult(f.controller.snapshot.results.matches[1]), true);
  assert.deepEqual(f.clipboardWrites[1], { text: 'a a', columnBlockLineCount: null });
});

test('multi keyword mode and result extraction are free', async (t) => {
  const f = setup(t, { documents: [source('AI CLI')] }); f.open('AI CLI');
  f.controller.selectMatchMode('multiKeywordLine');
  assert.equal(f.controller.snapshot.matchMode, 'multiKeywordLine');
  assert.equal(f.controller.snapshot.error, null);
  f.controller.findAll(); assert.ok(await f.controller.extractResults());
  assert.equal(f.session.entries.size, 2);
  assert.equal(f.model.getValue(), 'AI CLI');
});

test('Pro multi keyword modes disable replacement while advanced regex restores ordinary replacement', (t) => {
  const f = setup(t, { documents: [source('AI CLI')] }); f.open('AI CLI');
  f.controller.selectMatchMode('multiKeywordLine');
  assert.equal(f.controller.snapshot.isMultiKeyword, true);
  assert.equal(f.controller.snapshot.canReplace, false);
  f.controller.replaceCurrent();
  assert.equal(f.model.getValue(), 'AI CLI');
  f.controller.setRegex(true); f.controller.setQuery('(AI)'); f.controller.setReplaceText('$1!');
  assert.equal(f.controller.snapshot.isMultiKeyword, false);
  assert.equal(f.controller.snapshot.canReplace, true);
  f.controller.replaceCurrent(); assert.equal(f.model.getValue(), 'AI! CLI');
});


test('read-only editor targets remain searchable while write actions do not modify their models', async (t) => {
  const f = setup(t, { documents: [source('a a', { readOnlyInEditor: true })] }); f.open();
  assert.equal(f.controller.snapshot.disabled, false);
  assert.equal(f.controller.snapshot.canReplace, false);
  f.controller.next(); assert.equal(f.controller.snapshot.summary.totalMatches, 2);
  f.controller.replaceCurrent(); assert.equal(await f.controller.replaceAll(), null);
  assert.equal(f.model.getValue(), 'a a');
  assert.equal(f.entry.metadata.dirty, false);
});

test('extraction creates a dirty unsaved document and preserves source text, pin and undo history', async (t) => {
  const f = setup(t, { documents: [source('a first\na second', { pinned: true })] });
  const originalEntry = f.entry, originalModel = f.model;
  originalModel.pushStackElement();
  originalModel.pushEditOperations([], [{ range: { startLineNumber: 1, startColumn: 1,
    endLineNumber: 1, endColumn: 1 }, text: 'edited ' }], () => null); originalModel.pushStackElement();
  const text = originalModel.getValue(), revision = originalEntry.metadata.revision;
  f.open(); f.controller.findAll(); const id = await f.controller.extractResults();
  assert.ok(id); assert.deepEqual(f.extracted, [id]);
  const entry = f.session.entries.get(id);
  assert.equal(entry.metadata.path, null); assert.equal(entry.metadata.dirty, true);
  assert.equal(entry.savedText, ''); assert.equal(entry.buffer.getValue(), 'edited a first\na second');
  assert.equal(originalModel.getValue(), text); assert.equal(originalEntry.metadata.revision, revision);
  assert.equal(originalEntry.metadata.pinned, true);
  await originalModel.undo(); assert.equal(originalModel.getValue(), 'a first\na second');
  await entry.buffer.undo(); assert.equal(entry.buffer.getValue(), '');
});

test('extraction with 100 fixed tabs reports failure and leaves every existing model unchanged', async (t) => {
  const docs = Array.from({ length: 100 }, (_, index) => ({ id: index ? `doc-${index}` : 'source',
    name: `${index}.txt`, text: `a value ${index}`, pinned: true }));
  const f = setup(t, { documents: docs }); f.open(); f.controller.findAll();
  assert.equal(await f.controller.extractResults(), null);
  assert.equal(f.session.entries.size, 100);
  assert.deepEqual([...f.session.entries.values()].map(entry => entry.buffer.getValue()), docs.map(file => file.text));
  assert.ok(f.controller.snapshot.error); assert.equal(f.extracted.length, 0);
});

test('history uses fixed main resolved queries, exact deduplication and ten persisted entries', (t) => {
  const f = setup(t, { documents: [source('a')] }); f.open();
  f.controller.selectMatchMode('startsWith'); f.controller.next();
  assert.equal(f.controller.snapshot.history[0], 'a\\w*');
  f.controller.selectMatchMode('contains');
  for (let index = 0; index < 12; index++) { f.controller.setQuery(`q${index}`); f.controller.next(); }
  assert.equal(f.controller.snapshot.history.length, 10);
  f.controller.setQuery('q5'); f.controller.previous();
  assert.equal(f.controller.snapshot.history[0], 'q5');
  assert.equal(f.controller.snapshot.history.filter(value => value === 'q5').length, 1);
  assert.equal(f.controller.snapshot.storageWarning, false);
  f.controller.clearHistory(); assert.deepEqual(f.controller.snapshot.history, []);
});

test('storage read and write failures leave searching available and keep in-memory history', (t) => {
  const f = setup(t, { documents: [source('a')], storage: {
    getItem() { throw new Error('generated storage read failure'); },
    setItem() { throw new Error('generated storage write failure'); },
    removeItem() { throw new Error('generated storage removal failure'); },
  } });
  assert.equal(f.controller.snapshot.storageWarning, true);
  f.open(); f.controller.next();
  assert.equal(f.controller.snapshot.summary.totalMatches, 1);
  assert.deepEqual(f.controller.snapshot.history, ['a']);
  assert.equal(f.controller.snapshot.storageWarning, true);
  f.controller.clearHistory(); assert.deepEqual(f.controller.snapshot.history, []);
  assert.equal(f.controller.snapshot.storageWarning, true);
});

test('preview restores the captured input focus only after a current selection update', (t) => {
  let captured = 0, restored = 0;
  const f = setup(t, { documents: [source('a a')], captureInputFocus: () => {
    captured++; return () => { restored++; };
  } });
  f.open(); assert.equal(captured, 1); assert.equal(restored, 1);
  f.controller.next(); assert.equal(captured, 2); assert.equal(restored, 1);
  f.controller.setQuery('no match'); assert.equal(captured, 2); assert.equal(restored, 1);
});

test('disposing during batch replacement settles cancellation and releases auto-save pause', async (t) => {
  const f = setup(t, { documents: [source(repeated)] }); f.open();
  const pending = f.controller.replaceAll(); f.controller.dispose();
  assert.deepEqual(await pending, { replacedCount: 250, cancelled: true });
  assert.equal(f.frames.size, 0);
  assert.equal(f.session.autoSavePauseCount, 0);
  assert.equal(f.model.getValue().match(/X/g).length, 250);
});
