import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSideBySideRows } from './sideBySideRows.js';

const row = (id, kind, text, oldLineNumber = null, newLineNumber = null) => Object.freeze({
  id, kind, text, oldLineNumber, newLineNumber, omittedLineCount: 0, omittedTextKey: null,
});
const pair = (id, oldRow, newRow, oldSegments = null, newSegments = null) => ({
  id, kind: 'pair', oldRow, newRow, oldSegments, newSegments,
});

test('empty and unchanged rows preserve both input row references with no inline changes', () => {
  assert.deepEqual(buildSideBySideRows([]), []);
  const input = row(98, 'unchanged', 'same\ttext', 5, 7);
  const output = buildSideBySideRows([input]);
  assert.deepEqual(output, [pair(0, input, input)]);
  assert.equal(output[0].oldRow, input);
  assert.equal(output[0].newRow, input);
});

test('consecutive removed then added rows are paired by position rather than content similarity', () => {
  const removed = [row(8, 'removed', 'red', 1), row(9, 'removed', 'blue', 2)];
  const added = [row(10, 'added', 'blue', null, 1), row(11, 'added', 'red', null, 2)];
  const output = buildSideBySideRows([...removed, ...added]);
  assert.equal(output.length, 2);
  assert.equal(output[0].oldRow, removed[0]);
  assert.equal(output[0].newRow, added[0]);
  assert.equal(output[1].oldRow, removed[1]);
  assert.equal(output[1].newRow, added[1]);
  assert.ok(output.every(item => item.oldSegments && item.newSegments));
});

test('a paired replacement computes inline segments for old and new sides', () => {
  const removed = row(1, 'removed', 'cat', 42);
  const added = row(2, 'added', 'cut', null, 84);
  assert.deepEqual(buildSideBySideRows([removed, added]), [pair(0, removed, added,
    [{ text: 'c', isChanged: false }, { text: 'a', isChanged: true }, { text: 't', isChanged: false }],
    [{ text: 'c', isChanged: false }, { text: 'u', isChanged: true }, { text: 't', isChanged: false }])]);
});

test('more removed rows leave old-only cells without inline highlighting', () => {
  const removed = [row(1, 'removed', 'old1', 1), row(2, 'removed', 'old2', 2), row(3, 'removed', '', 3)];
  const added = row(4, 'added', 'new', null, 1);
  const output = buildSideBySideRows([...removed, added]);
  assert.equal(output.length, 3);
  assert.equal(output[0].newRow, added);
  assert.deepEqual(output[1], pair(1, removed[1], null));
  assert.deepEqual(output[2], pair(2, removed[2], null));
});

test('more added rows leave new-only cells without inline highlighting', () => {
  const removed = row(1, 'removed', 'old', 1);
  const added = [row(2, 'added', 'new1', null, 1), row(3, 'added', 'new2', null, 2)];
  const output = buildSideBySideRows([removed, ...added]);
  assert.equal(output.length, 2);
  assert.equal(output[0].oldRow, removed);
  assert.deepEqual(output[1], pair(1, null, added[1]));
});

test('added rows before removed rows stay one-sided and do not pair backwards', () => {
  const added = [row(1, 'added', 'new1', null, 1), row(2, 'added', 'new2', null, 2)];
  const removed = [row(3, 'removed', 'old1', 1), row(4, 'removed', 'old2', 2)];
  assert.deepEqual(buildSideBySideRows([...added, ...removed]), [
    pair(0, null, added[0]), pair(1, null, added[1]), pair(2, removed[0], null), pair(3, removed[1], null),
  ]);
});

test('unchanged and omitted rows break replacement groups and preserve omission metadata', () => {
  const removed = row(3, 'removed', 'old', 2);
  const unchanged = row(4, 'unchanged', 'same', 3, 2);
  const omitted = Object.freeze({ id: 5, kind: 'omitted', text: '', oldLineNumber: null,
    newLineNumber: null, omittedLineCount: 900, omittedTextKey: 'app.diff_omitted_unchanged_lines_placeholder' });
  const added = row(6, 'added', 'new', null, 903);
  assert.deepEqual(buildSideBySideRows([removed, unchanged, omitted, added]), [
    pair(0, removed, null), pair(1, unchanged, unchanged),
    { id: 2, kind: 'omitted', omittedLineCount: 900, omittedTextKey: omitted.omittedTextKey },
    pair(3, null, added),
  ]);
});

test('omitted rows preserve localized keys without interpreting display text', () => {
  const omitted = { id: 10, kind: 'omitted', text: 'not used', omittedLineCount: 12,
    omittedTextKey: 'app.diff_omitted_changed_lines_placeholder' };
  assert.deepEqual(buildSideBySideRows([omitted]), [{ id: 0, kind: 'omitted',
    omittedLineCount: 12, omittedTextKey: omitted.omittedTextKey }]);
});

test('IDs are consecutive across separate hunks and duplicate source IDs are preserved only in rows', () => {
  const a = row(9, 'added', 'a', null, 1), b = row(9, 'removed', 'b', 1);
  const c = row(9, 'added', 'c', null, 2), d = row(9, 'unchanged', 'd', 2, 3);
  const e = row(9, 'removed', 'e', 3), f = row(9, 'added', 'f', null, 4);
  const input = Object.freeze([a, b, c, d, e, f]);
  const output = buildSideBySideRows(input);
  assert.deepEqual(output.map(item => item.id), [0, 1, 2, 3]);
  assert.equal(output[0].newRow, a);
  assert.equal(output[1].oldRow, b);
  assert.equal(output[1].newRow, c);
  assert.equal(output[2].oldRow, d);
  assert.equal(output[3].oldRow, e);
  assert.equal(output[3].newRow, f);
  assert.deepEqual(input, [a, b, c, d, e, f]);
});

test('paired empty lines and canonical equivalence keep the original fast-return behavior', () => {
  for (const [oldText, newText] of [['', ''], ['e\u0301', 'é']]) {
    const oldRow = row(1, 'removed', oldText, 1), newRow = row(2, 'added', newText, null, 1);
    assert.deepEqual(buildSideBySideRows([oldRow, newRow]), [pair(0, oldRow, newRow,
      [{ text: oldText, isChanged: false }], [{ text: oldText, isChanged: false }])]);
  }
});
