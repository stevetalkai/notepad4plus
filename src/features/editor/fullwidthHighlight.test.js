import test from 'node:test';
import assert from 'node:assert/strict';
import { fullwidthEnabled, fullwidthRanges, installFullwidthHighlight, FULLWIDTH_MAX_LENGTH } from './fullwidthHighlight.js';
import { normalizeAppearance, readAppearance, writeAppearance } from '../layout/appearancePreferences.js';

const enabled = { highlightFullwidthPunctuation: true, fullwidthPunctuationHighlightScope: 'code' };

test('source defaults highlight code; text scope is applied at render time', () => {
  const preferences = normalizeAppearance();
  assert.equal(preferences.highlightFullwidthPunctuation, true);
  assert.equal(preferences.fullwidthPunctuationHighlightScope, 'code');
  assert.equal(fullwidthEnabled(preferences, 'javascript'), true);
  for (const id of ['plaintext', 'markdown', 'mdx']) {
    assert.equal(fullwidthEnabled(enabled, id), false);
    assert.equal(fullwidthEnabled({ ...enabled, fullwidthPunctuationHighlightScope: 'all' }, id), true);
  }
  assert.equal(fullwidthEnabled(enabled, 'javascript'), true);
  assert.equal(fullwidthEnabled({ ...enabled, highlightFullwidthPunctuation: false }, 'javascript'), false);
  const map = new Map();
  const storage = { getItem: key => map.get(key), setItem: (key, value) => map.set(key, value) };
  writeAppearance(storage, normalizeAppearance({ highlightFullwidthPunctuation: false, fullwidthPunctuationHighlightScope: 'all' }));
  assert.equal(readAppearance(storage).highlightFullwidthPunctuation, false);
  assert.equal(readAppearance(storage).fullwidthPunctuationHighlightScope, 'all');
});

test('source character ranges exclude Latin letters, digits and ordinary punctuation, and retain UTF16 offsets', () => {
  const text = '😀aＡＺ０９ ,.; \n\u3000、。！／：＠［｀｛･';
  const ranges = fullwidthRanges(text);
  assert.equal(ranges.length, 11);
  assert.equal(ranges[0].start, text.indexOf('\u3000'));
  assert.equal(ranges[0].className, 'fullwidth-space-highlight');
  assert.ok(ranges.slice(1).every(item => item.className === 'fullwidth-punctuation-highlight'));
  assert.ok(ranges.every(item => item.end === item.start + 1));
  assert.deepEqual(fullwidthRanges('normal text ,.; Ａ０'), []);
  assert.deepEqual(fullwidthRanges('！'), [{ start: 0, end: 1, className: 'fullwidth-punctuation-highlight' }]);
});

test('300000 UTF16 units are permitted, larger text is skipped; at most the first 5000 decorations appear', () => {
  assert.equal(fullwidthRanges('a'.repeat(FULLWIDTH_MAX_LENGTH - 1) + '！').length, 1);
  assert.equal(fullwidthRanges('a'.repeat(FULLWIDTH_MAX_LENGTH) + '！').length, 0);
  const limited = fullwidthRanges('！'.repeat(6000));
  assert.equal(limited.length, 5000);
  assert.equal(limited.at(-1).start, 4999);
});

function fixture() {
  const handlers = new Map();
  const pending = new Map();
  let nextId = 0, items = [], preferences = { ...enabled }, model;
  const createModel = (text, language = 'javascript') => ({ getValue: () => text, getValueLength: () => text.length,
    isDisposed: () => false, getLanguageId: () => language,
    getPositionAt: offset => { const lines = text.slice(0, offset).split('\n'); return { lineNumber: lines.length, column: lines.at(-1).length + 1 }; } });
  model = createModel('😀！\n\u3000');
  const listen = name => fn => { handlers.set(name, fn); return { dispose: () => handlers.delete(name) }; };
  const editor = { getModel: () => model,
    createDecorationsCollection: () => ({ clear: () => { items = []; }, set: value => { items = value; } }),
    onDidChangeModel: listen('model'), onDidChangeModelContent: listen('content'), onDidChangeModelLanguage: listen('language') };
  const timers = { setTimeout: (fn, delay) => { assert.equal(delay, 120); pending.set(++nextId, fn); return nextId; }, clearTimeout: id => pending.delete(id) };
  const installed = installFullwidthHighlight(editor, () => preferences, timers);
  return { installed, handlers, pending, items: () => items, setPreferences: value => { preferences = value; },
    setModel: text => { model = text === null ? null : createModel(text); handlers.get('model')?.(); },
    flush: () => { const jobs = [...pending.values()]; pending.clear(); jobs.forEach(fn => fn()); } };
}

test('real event installation debounces edits and maps UTF16 offsets to line and column without changing text', () => {
  const f = fixture();
  f.handlers.get('content')(); f.handlers.get('content')();
  assert.equal(f.pending.size, 1);
  f.flush();
  assert.deepEqual(f.items().map(item => item.range), [
    { startLineNumber: 1, startColumn: 3, endLineNumber: 1, endColumn: 4 },
    { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 2 },
  ]);
  f.installed.dispose();
});

test('turning it off, model switch, oversize and disposal clear decorations and cancel pending callbacks', () => {
  const f = fixture(); f.flush(); assert.equal(f.items().length, 2);
  f.setPreferences({ ...enabled, highlightFullwidthPunctuation: false }); f.installed.refresh();
  assert.deepEqual(f.items(), []); assert.equal(f.pending.size, 0);
  f.setPreferences(enabled); f.installed.refresh(); f.setModel('new！');
  assert.equal(f.pending.size, 1); f.flush(); assert.equal(f.items()[0].range.startColumn, 4);
  f.setModel('！'.repeat(FULLWIDTH_MAX_LENGTH + 1));
  assert.deepEqual(f.items(), []); assert.equal(f.pending.size, 0);
  f.setModel('！'); const staleCallback = [...f.pending.values()][0];
  f.installed.dispose(); staleCallback();
  assert.equal(f.handlers.size, 0); assert.equal(f.pending.size, 0); assert.deepEqual(f.items(), []);
});
