import test from 'node:test';
import assert from 'node:assert/strict';
import { FolderSearchHighlights } from './FolderSearchHighlights.js';
import { harness, settle } from './folderSearchTestSupport.js';

function fixture(lines) {
  const ids = new Map([['other-feature', { untouched: true }]]), contents = new Set(), changes = new Set(), disposals = new Set();
  let number = 0, current = true;
  const replace = (previous, next) => {
    previous.forEach(id => ids.delete(id));
    return next.map(item => { const id = `folder-${++number}`; ids.set(id, item); return id; });
  };
  const subscribe = listeners => callback => { listeners.add(callback); return { dispose: () => listeners.delete(callback) }; };
  const model = { isDisposed: () => false, getLineCount: () => lines.length, getLineContent: line => lines[line - 1],
    deltaDecorations: replace, onDidChangeContent: subscribe(contents) };
  const editor = { getModel: () => model, deltaDecorations: replace, onDidChangeModel: subscribe(changes), onDidDispose: subscribe(disposals) };
  const owner = new FolderSearchHighlights();
  const apply = (mode = 'multiKeywordLine', line = 1, matchCase = false) => owner.apply({ editor, model,
    selection: { startLineNumber: line }, request: { query: 'one two', mode, matchCase }, isCurrent: () => current });
  return { owner, model, editor, ids, contents, changes, disposals, apply,
    invalidate: () => { current = false; owner.reconcile(); }, highlights: () => [...ids.values()].filter(item => !item.untouched) };
}

test('line highlighting requires every token and changes only this feature decoration IDs', t => {
  const f = fixture(['ONE one two', 'one']); t.after(f.owner.dispose);
  assert.equal(f.apply(), true); assert.equal(f.highlights().length, 3); assert.equal(f.ids.has('other-feature'), true);
  assert.deepEqual(f.highlights().map(item => item.range.startColumn), [1, 5, 9]);
  assert.equal(f.apply('multiKeywordLine', 2), false); assert.equal(f.highlights().length, 0);
  assert.equal(f.ids.has('other-feature'), true);
});

test('paragraph highlighting spans nonblank neighboring lines but never crosses a blank separator', t => {
  const f = fixture(['outside one', '', 'ONE', 'two', 'one', ' ', 'two']); t.after(f.owner.dispose);
  assert.equal(f.apply('multiKeywordParagraph', 4), true);
  assert.deepEqual(f.highlights().map(item => item.range.startLineNumber), [3, 4, 5]);
  assert.equal(f.apply('multiKeywordParagraph', 6), false); assert.equal(f.highlights().length, 0);
  assert.equal(f.apply('multiKeywordParagraph', 1), false);
});

test('keyword highlighting obeys match case and the shared 64-range cap', t => {
  const f = fixture(['one two '.repeat(100)]); t.after(f.owner.dispose);
  assert.equal(f.apply(), true); assert.equal(f.highlights().length, 64);
  const uppercase = fixture(['ONE TWO']); t.after(uppercase.owner.dispose);
  assert.equal(uppercase.apply('multiKeywordLine', 1, true), false); assert.equal(uppercase.apply(), true);
});

test('model content/model identity/editor disposal or a stale request removes owned ranges and subscriptions', t => {
  for (const kind of ['contents', 'changes', 'disposals', 'stale']) {
    const f = fixture(['one two']); t.after(f.owner.dispose); f.apply();
    if (kind === 'stale') f.invalidate(); else [...f[kind]].forEach(callback => callback());
    assert.equal(f.highlights().length, 0); assert.equal(f.ids.has('other-feature'), true);
    assert.equal(f.contents.size, 0); assert.equal(f.changes.size, 0); assert.equal(f.disposals.size, 0);
  }
});

test('folder store clears highlights on close/navigation cancellation/root switch/document switch', async t => {
  for (const operation of ['close', 'navigation', 'root', 'document']) {
    const h = harness(), f = fixture(['one two']); t.after(h.store.dispose); t.after(f.owner.dispose);
    h.documentSession.activeId = 'active'; h.documentSession.getBuffer = id => id === 'active' ? f.model : null;
    h.store.selectMode('multiKeywordLine'); h.store.setQuery('one two'); await h.store.start();
    const request = h.store.getSnapshot().request;
    assert.equal(h.store.revealHighlights(f.editor, f.model, { startLineNumber: 1 }, request), true);
    assert.equal(f.highlights().length, 2);
    if (operation === 'close') h.store.closeResults();
    else if (operation === 'navigation') h.store.cancelNavigation();
    else if (operation === 'root') h.workspace.replaceRoot(null);
    else { h.documentSession.activeId = 'other'; h.publishSession(); }
    await settle(); assert.equal(f.highlights().length, 0); assert.equal(f.ids.has('other-feature'), true);
  }
});

test('sidebar edits keep using the frozen result query and temporary hiding preserves existing ranges', async t => {
  const h = harness(), f = fixture(['one two']); t.after(h.store.dispose); t.after(f.owner.dispose);
  h.documentSession.activeId = 'active'; h.documentSession.getBuffer = () => f.model;
  h.store.selectMode('multiKeywordLine'); h.store.setQuery('one two'); await h.store.start();
  const request = h.store.getSnapshot().request;
  h.store.setQuery('other draft'); h.store.setMatchCase(true); h.store.selectMode('standard');
  assert.equal(h.store.revealHighlights(f.editor, f.model, { startLineNumber: 1 }, request), true);
  h.store.setTemporarilyHidden(true); assert.equal(f.highlights().length, 2);
  h.store.setTemporarilyHidden(false); assert.equal(f.highlights().length, 2);
});

test('highlight tokens split NEL while internal zero-width spaces and BOM remain literal keyword characters', t => {
  const f = fixture(['\uFEFFone two\uFEFF', 'one\u200Btwo three']); t.after(f.owner.dispose);
  assert.equal(f.owner.apply({ editor: f.editor, model: f.model, selection: { startLineNumber: 1 },
    request: { query: '\uFEFFone\u0085two\uFEFF', mode: 'multiKeywordLine', matchCase: true }, isCurrent: () => true }), true);
  assert.deepEqual(f.highlights().map(item => [item.range.startColumn, item.range.endColumn]), [[1, 5], [6, 10]]);
  assert.equal(f.owner.apply({ editor: f.editor, model: f.model, selection: { startLineNumber: 1 },
    request: { query: 'one\u200Btwo', mode: 'multiKeywordLine', matchCase: true }, isCurrent: () => true }), false);
  assert.equal(f.owner.apply({ editor: f.editor, model: f.model, selection: { startLineNumber: 2 },
    request: { query: 'one\u200Btwo\u0085three', mode: 'multiKeywordLine', matchCase: true }, isCurrent: () => true }), true);
  assert.deepEqual(f.highlights().map(item => [item.range.startColumn, item.range.endColumn]), [[1, 8], [9, 14]]);
});

test('paragraph highlights stop at NEL or zero-width blank lines but a BOM line remains part of the paragraph', t => {
  for (const blank of ['\u0085', '\u200B']) {
    const f = fixture(['one', blank, 'two']); t.after(f.owner.dispose);
    assert.equal(f.apply('multiKeywordParagraph', 1), false);
  }
  const f = fixture(['one', '\uFEFF', 'two']); t.after(f.owner.dispose);
  assert.equal(f.apply('multiKeywordParagraph', 1), true);
  assert.deepEqual(f.highlights().map(item => item.range.startLineNumber), [1, 3]);
});
