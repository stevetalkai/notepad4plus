import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { SplitEditors } from './SplitEditors.js';

function fixture() {
  const { session, id: first, buffer } = setup();
  const second = session.add({ id: 'second', text: '中文🙂 needle\n短行', name: 'second.txt' });
  const model = session.getBuffer(second), lines = model.getValue().split('\n');
  model.getLineCount = () => lines.length;
  model.getLineMaxColumn = line => lines[line - 1].length + 1;
  session.activate(first);
  const split = new SplitEditors(session); split.connect(); const events = []; let installed = buffer;
  const editor = { getModel: () => installed, setModel: model => { installed = model; }, setSelection: range => events.push(['select', range]),
    setPosition: position => events.push(['position', position]), revealRangeInCenter: range => events.push(['range', range]),
    revealLineInCenter: line => events.push(['line', line]), focus: () => events.push(['focus']) };
  split.onReady('primary', editor);
  return { session, first, second, split, model, editor, events, install: () => { installed = session.getBuffer(session.activeId); } };
}

test('range navigation waits for the correct model and preserves Monaco UTF-16 columns around emoji', t => {
  const f = fixture(); t.after(f.split.dispose); f.session.activate(f.second);
  let revealed = null;
  assert.equal(f.split.navigatePrimary(f.second, 1, { startColumn: 3, endColumn: 5,
    onReveal: (...args) => { revealed = args; } }), true);
  assert.equal(f.split.flushFocus(), false); assert.deepEqual(f.events, []);
  f.install(); assert.equal(f.split.flushFocus(), true);
  const range = { startLineNumber: 1, startColumn: 3, endLineNumber: 1, endColumn: 5 };
  assert.deepEqual(f.events, [['select', range], ['range', range], ['focus']]);
  assert.deepEqual(revealed, [f.editor, f.model, range]); assert.equal(f.split.flushFocus(), false);
});

test('stale line and columns are clamped to the actual line after opening a changed file', t => {
  const f = fixture(); t.after(f.split.dispose); f.session.activate(f.second);
  assert.equal(f.split.navigatePrimary(f.second, 999, { startColumn: 50, endColumn: 100 }), true);
  f.install(); f.split.flushFocus();
  assert.deepEqual(f.events[0], ['select', { startLineNumber: 2, startColumn: 3, endLineNumber: 2, endColumn: 3 }]);
});

test('range liveness is checked after installation and cancels selection, reveal callback and focus', t => {
  const f = fixture(); t.after(f.split.dispose); f.session.activate(f.second); let current = true, reveals = 0;
  f.split.navigatePrimary(f.second, 1, { startColumn: 1, endColumn: 2, isCurrent: () => current, onReveal: () => reveals++ });
  current = false; f.install(); assert.equal(f.split.flushFocus(), false);
  assert.equal(reveals, 0); assert.deepEqual(f.events, []); assert.equal(f.split.pendingNavigation, null);
});

test('annotation callers keep the original column-one position and line reveal behavior', t => {
  const f = fixture(); t.after(f.split.dispose); f.session.activate(f.second);
  f.split.navigatePrimary(f.second, 99); f.install(); f.split.flushFocus();
  assert.deepEqual(f.events, [['position', { lineNumber: 2, column: 1 }], ['line', 2], ['focus']]);
});

test('invalid range or initially cancelled target never creates pending navigation', t => {
  const f = fixture(); t.after(f.split.dispose); f.session.activate(f.second);
  assert.equal(f.split.navigatePrimary(f.second, 1, { startColumn: 5, endColumn: 2 }), false);
  assert.equal(f.split.navigatePrimary(f.second, 1, { startColumn: 1.5, endColumn: 2 }), false);
  assert.equal(f.split.navigatePrimary(f.second, 1, { startColumn: 1, endColumn: 2, isCurrent: () => false }), false);
  assert.equal(f.split.pendingNavigation, null);
});
