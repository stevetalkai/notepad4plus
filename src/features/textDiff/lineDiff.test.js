import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { computeLineDiff } from './lineDiff.js';
import { linearSpaceMyers } from './linearSpaceMyers.js';

const summary = (addedLines, removedLines, unchangedLines) => ({ addedLines, removedLines, unchangedLines,
  changedLines: addedLines + removedLines, hasChanges: addedLines + removedLines > 0 });
const shape = (kind, oldLineNumber, newLineNumber, text) => ({ kind, oldLineNumber, newLineNumber, text,
  omittedLineCount: 0, omittedTextKey: null });
const numbered = rows => rows.map((row, id) => ({ id, ...row }));
const sequence = count => Array.from({ length: count }, (_, index) => `line ${index + 1}`);

test('Swift empty strings and terminal blank lines remain real lines', () => {
  assert.deepEqual(computeLineDiff('', ''), { rows: [{ id: 0, ...shape('unchanged', 1, 1, '') }], summary: summary(0, 0, 1) });
  assert.deepEqual(computeLineDiff('', '\n'), { rows: numbered([shape('unchanged', 1, 1, ''), shape('added', null, 2, '')]),
    summary: summary(1, 0, 1) });
  assert.deepEqual(computeLineDiff('a\n', 'a'), { rows: numbered([shape('unchanged', 1, 1, 'a'), shape('removed', 2, null, '')]),
    summary: summary(0, 1, 1) });
  assert.deepEqual(computeLineDiff('\n\n', '\n').summary, summary(0, 1, 2));
});

test('CRLF and lone CR normalize before matching while Unicode line separators remain inside their lines', () => {
  const result = computeLineDiff('a\r\nb\rc\n', 'a\nb\nc\n');
  assert.deepEqual(result.summary, summary(0, 0, 4));
  assert.deepEqual(result.rows.map(row => row.text), ['a', 'b', 'c', '']);
  assert.deepEqual(computeLineDiff('\r\n', '\r').summary, summary(0, 0, 2));
  assert.deepEqual(computeLineDiff('a\u0085b\u2028c\u2029d', 'a\u0085b\u2028c\u2029d').summary, summary(0, 0, 1));
});

test('Swift canonical equivalence does not normalize the actual displayed line text', () => {
  const original = 'e\u0301\n\u1100\u1161\n👩‍👩‍👧‍👦';
  const result = computeLineDiff(original, 'é\n가\n👩‍👩‍👧‍👦');
  assert.deepEqual(result.summary, summary(0, 0, 3));
  assert.deepEqual(result.rows.map(row => row.text), original.split('\n'));
  const changed = computeLineDiff('é\nold', 'e\u0301\nnew e\u0301');
  assert.equal(changed.rows[0].text, 'é'); assert.equal(changed.rows.at(-1).text, 'new e\u0301');
  assert.deepEqual(changed.summary, summary(1, 1, 1));
});

test('replacement rows preserve original removal precedence and both line-number columns', () => {
  assert.deepEqual(computeLineDiff('a\nb\nc', 'x\ny\nz'), { rows: numbered([
    shape('removed', 1, null, 'a'), shape('removed', 2, null, 'b'), shape('removed', 3, null, 'c'),
    shape('added', null, 1, 'x'), shape('added', null, 2, 'y'), shape('added', null, 3, 'z'),
  ]), summary: summary(3, 3, 0) });
});

// Goldens captured from Foundation [String].difference(from:) on the fixed-main
// development machine. Repeated equal lines distinguish Swift's chosen path
// from other shortest-edit implementations with different tie preferences.
for (const [old, updated, removals, insertions] of [
  [['a', 'b'], ['b', 'a'], [0], [1]],
  [['a', 'a', 'b'], ['a', 'b', 'a'], [1], [2]],
  [['a', 'b', 'a'], ['b', 'a', 'b'], [0], [2]],
  [['x', 'a', 'x', 'a', 'x'], ['a', 'x', 'a', 'x', 'a'], [0], [4]],
  [['a', 'b', 'c'], ['x', 'y', 'z'], [0, 1, 2], [0, 1, 2]],
  [['a'], ['b'], [0], [0]],
  [[], ['a', 'b'], [], [0, 1]],
  [['a', 'b'], [], [0, 1], []],
]) {
  test(`Swift middle-snake offsets for ${JSON.stringify(old)} to ${JSON.stringify(updated)}`, () => {
    const actual = linearSpaceMyers(old, updated);
    assert.deepEqual(actual.removals.sort((a, b) => a - b), removals);
    assert.deepEqual(actual.insertions.sort((a, b) => a - b), insertions);
  });
}

test('a moved repeated line has the original Swift row alignment', () => {
  assert.deepEqual(computeLineDiff('a\nb\na', 'b\na\nb'), { rows: numbered([
    shape('removed', 1, null, 'a'), shape('unchanged', 2, 1, 'b'), shape('unchanged', 3, 2, 'a'), shape('added', null, 3, 'b'),
  ]), summary: summary(1, 1, 2) });
});

test('default context keeps three rows beside changes and folds with original key/count', () => {
  const original = sequence(20), updated = [...original]; updated[9] = 'changed';
  const result = computeLineDiff(original.join('\n'), updated.join('\n'));
  assert.deepEqual(result.summary, summary(1, 1, 19));
  assert.deepEqual(result.rows.map(row => [row.kind, row.oldLineNumber, row.newLineNumber, row.omittedLineCount]), [
    ['omitted', null, null, 6], ['unchanged', 7, 7, 0], ['unchanged', 8, 8, 0], ['unchanged', 9, 9, 0],
    ['removed', 10, null, 0], ['added', null, 10, 0], ['unchanged', 11, 11, 0], ['unchanged', 12, 12, 0],
    ['unchanged', 13, 13, 0], ['omitted', null, null, 7],
  ]);
  for (const row of result.rows.filter(row => row.kind === 'omitted')) {
    assert.equal(row.text, ''); assert.equal(row.omittedTextKey, 'app.collapsed_placeholder_unchanged_lines');
  }
  assert.deepEqual(result.rows.map(row => row.id), Array.from({ length: 10 }, (_, index) => index));
});

test('zero/negative context folds all unchanged rows but an entirely unchanged file is not context-folded', () => {
  const original = sequence(20), updated = [...original]; updated[9] = 'changed';
  const result = computeLineDiff(original.join('\n'), updated.join('\n'), { contextLineCount: 0 });
  assert.deepEqual(result.rows.map(row => [row.kind, row.omittedLineCount]), [['omitted', 9], ['removed', 0], ['added', 0], ['omitted', 10]]);
  assert.deepEqual(computeLineDiff(original.join('\n'), updated.join('\n'), { contextLineCount: -4 }), result);
  const noChange = computeLineDiff(original.join('\n'), original.join('\n'), { contextLineCount: 0 });
  assert.equal(noChange.rows.length, 20); assert.ok(noChange.rows.every(row => row.kind === 'unchanged'));
});

test('default 600 visible rows do not reduce full-file unchanged statistics', () => {
  const body = sequence(1000).join('\n'), result = computeLineDiff(body, body);
  assert.deepEqual(result.summary, summary(0, 0, 1000)); assert.equal(result.rows.length, 600);
  const omitted = result.rows[300];
  assert.deepEqual(omitted, { id: 300, kind: 'omitted', oldLineNumber: null, newLineNumber: null, text: '',
    omittedLineCount: 401, omittedTextKey: 'app.omitted_placeholder_lines_in_diff_preview' });
  assert.equal(result.rows[299].oldLineNumber, 300); assert.equal(result.rows[301].oldLineNumber, 702);
  assert.equal(result.rows.at(-1).id, 599);
});

test('visible limit clamps to 80 and odd limits retain the original floor/head split', () => {
  const body = sequence(100).join('\n'), clamped = computeLineDiff(body, body, { maxVisibleRows: -10 });
  assert.equal(clamped.rows.length, 80); assert.equal(clamped.rows[40].omittedLineCount, 21);
  assert.equal(clamped.rows[41].oldLineNumber, 62);
  const odd = computeLineDiff(body, body, { maxVisibleRows: 81 });
  assert.equal(odd.rows[40].omittedLineCount, 20); assert.equal(odd.rows[41].oldLineNumber, 61);
});

test('large replacement statistics include changes beyond the displayed head/tail', () => {
  const old = sequence(1000), updated = old.map(line => `new ${line}`), result = computeLineDiff(old.join('\n'), updated.join('\n'));
  assert.deepEqual(result.summary, summary(1000, 1000, 0)); assert.equal(result.rows.length, 600);
  assert.equal(result.rows[300].omittedLineCount, 1401);
  assert.equal(result.rows[0].oldLineNumber, 1); assert.equal(result.rows.at(-1).newLineNumber, 1000);
});

test('visible truncation follows context folding and counts omitted display rows rather than the full hidden-line total', () => {
  const original = sequence(1500), updated = original.map((line, index) => index % 10 === 0 ? `new ${line}` : line);
  const result = computeLineDiff(original.join('\n'), updated.join('\n'), { contextLineCount: 0, maxVisibleRows: 80 });
  assert.deepEqual(result.summary, summary(150, 150, 1350)); assert.equal(result.rows.length, 80);
  assert.equal(result.rows[40].omittedTextKey, 'app.omitted_placeholder_lines_in_diff_preview');
  assert.equal(result.rows[40].omittedLineCount, 371); // 450 folded rows - 40 head - 39 tail.
  assert.ok(result.rows.some(row => row.omittedTextKey === 'app.collapsed_placeholder_unchanged_lines'));
  assert.deepEqual(result.rows.map(row => row.id), Array.from({ length: 80 }, (_, index) => index));
});

// An independent small dynamic-programming oracle verifies edit optimality; it
// is test-only and deliberately does not choose the production algorithm's path.
function commonLength(old, updated) {
  let previous = new Array(updated.length + 1).fill(0);
  for (const value of old) {
    const next = [0];
    for (let index = 0; index < updated.length; index++) next.push(value === updated[index]
      ? previous[index] + 1 : Math.max(next[index], previous[index + 1]));
    previous = next;
  }
  return previous.at(-1);
}

test('all 961 short binary sequence pairs reconstruct the destination with a minimum number of edits', () => {
  const values = [[]];
  for (let length = 1; length <= 4; length++) for (let bits = 0; bits < 2 ** length; bits++) {
    values.push(Array.from({ length }, (_, index) => bits & 2 ** index ? 'a' : 'b'));
  }
  for (const old of values) for (const updated of values) {
    const { removals, insertions } = linearSpaceMyers(old, updated);
    assert.equal(new Set(removals).size, removals.length); assert.equal(new Set(insertions).size, insertions.length);
    const actual = [...old];
    for (const offset of removals.sort((a, b) => b - a)) { assert.ok(offset >= 0 && offset < old.length); actual.splice(offset, 1); }
    for (const offset of insertions.sort((a, b) => a - b)) { assert.ok(offset >= 0 && offset < updated.length); actual.splice(offset, 0, updated[offset]); }
    assert.deepEqual(actual, updated);
    const common = commonLength(old, updated);
    assert.equal(removals.length, old.length - common); assert.equal(insertions.length, updated.length - common);
  }
});

test('high edit distance completes with a small heap instead of retaining a quadratic per-depth trace', () => {
  const module = new URL('./lineDiff.js', import.meta.url).href;
  const source = String.raw`import {computeLineDiff} from ${JSON.stringify(module)};
    const a=Array.from({length:2500},(_,i)=>'old '+i).join('\n');
    const b=Array.from({length:2500},(_,i)=>'new '+i).join('\n');
    const result=computeLineDiff(a,b);
    process.stdout.write(JSON.stringify({summary:result.summary,rows:result.rows.length}));`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=32', '--input-type=module', '-e', source], { encoding: 'utf8', timeout: 15000 });
  assert.equal(child.status, 0, child.stderr || child.error?.message);
  assert.deepEqual(JSON.parse(child.stdout), { summary: summary(2500, 2500, 0), rows: 600 });
});

test('invalid input and noninteger layout limits are rejected before allocating search storage', () => {
  assert.throws(() => computeLineDiff(null, ''), TypeError); assert.throws(() => computeLineDiff('', undefined), TypeError);
  for (const value of [NaN, Infinity, 3.2, '3']) {
    assert.throws(() => computeLineDiff('', '', { contextLineCount: value }), TypeError);
    assert.throws(() => computeLineDiff('', '', { maxVisibleRows: value }), TypeError);
  }
});
