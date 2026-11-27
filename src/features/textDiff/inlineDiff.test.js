import test from 'node:test';
import assert from 'node:assert/strict';
import { computeInlineDiff } from './inlineDiff.js';

const segment = (text, isChanged = false) => ({ text, isChanged });
const texts = (segments) => segments.map(item => item.text).join('');

test('identical text preserves original content and the original empty-string exception', () => {
  for (const text of ['', 'same', '\t\r\n', '👨‍👩‍👧‍👦🇨🇳']) {
    assert.deepEqual(computeInlineDiff(text, text), {
      oldSegments: [segment(text)], newSegments: [segment(text)],
    });
  }
});

test('whole-string canonical equality uses old original spelling on both sides', () => {
  for (const [oldText, newText] of [
    ['Cafe\u0301', 'Café'], ['Café', 'Cafe\u0301'],
    ['가', '가'], ['a\u0315\u0300', 'a\u0300\u0315'],
  ]) {
    assert.deepEqual(computeInlineDiff(oldText, newText), {
      oldSegments: [segment(oldText)], newSegments: [segment(oldText)],
    });
  }
});

test('partial canonical matches in LCS retain each side original graphemes', () => {
  assert.deepEqual(computeInlineDiff('Cafe\u0301 x', 'Café y'), {
    oldSegments: [segment('Cafe\u0301 '), segment('x', true)],
    newSegments: [segment('Café '), segment('y', true)],
  });
});

test('equal LCS continuations choose new insertion before old removal', () => {
  assert.deepEqual(computeInlineDiff('ab', 'ba'), {
    oldSegments: [segment('a'), segment('b', true)],
    newSegments: [segment('b', true), segment('a')],
  });
  assert.deepEqual(computeInlineDiff('aba', 'bab'), {
    oldSegments: [segment('ab'), segment('a', true)],
    newSegments: [segment('b', true), segment('ab')],
  });
});

test('insertions deletions and replacements merge adjacent equal change states', () => {
  assert.deepEqual(computeInlineDiff('hello world', 'hello bright world'), {
    oldSegments: [segment('hello world')],
    newSegments: [segment('hello '), segment('bright ', true), segment('world')],
  });
  assert.deepEqual(computeInlineDiff('cat', 'cut'), {
    oldSegments: [segment('c'), segment('a', true), segment('t')],
    newSegments: [segment('c'), segment('u', true), segment('t')],
  });
  assert.deepEqual(computeInlineDiff('abc', ''), {
    oldSegments: [segment('abc', true)], newSegments: [],
  });
  assert.deepEqual(computeInlineDiff('', 'abc'), {
    oldSegments: [], newSegments: [segment('abc', true)],
  });
});

test('graphemes do not split combining marks families flags or skin-tone sequences', () => {
  for (const [oldGlyph, newGlyph] of [
    ['👨‍👩‍👧‍👦', '👩‍👩‍👧‍👦'], ['🇨🇳', '🇯🇵'], ['👍🏽', '👍🏻'],
    ['e\u0301', 'e\u0300'], ['✈️', '✈︎'], ['가', '거'],
  ]) {
    assert.deepEqual(computeInlineDiff(`a${oldGlyph}z`, `a${newGlyph}z`), {
      oldSegments: [segment('a'), segment(oldGlyph, true), segment('z')],
      newSegments: [segment('a'), segment(newGlyph, true), segment('z')],
    });
  }
});

test('CRLF is a single grapheme while whitespace case and line endings stay significant', () => {
  assert.deepEqual(computeInlineDiff('A\r\nB', 'A\nB'), {
    oldSegments: [segment('A'), segment('\r\n', true), segment('B')],
    newSegments: [segment('A'), segment('\n', true), segment('B')],
  });
  assert.deepEqual(computeInlineDiff('a ', 'A\t'), {
    oldSegments: [segment('a ', true)], newSegments: [segment('A\t', true)],
  });
});

test('exactly 700 combined graphemes retain unchanged inner islands with LCS', () => {
  const prefix = 'a'.repeat(174), suffix = 'b'.repeat(173);
  assert.deepEqual(computeInlineDiff(`${prefix}xMy${suffix}`, `${prefix}zMw${suffix}`), {
    oldSegments: [segment(prefix), segment('x', true), segment('M'), segment('y', true), segment(suffix)],
    newSegments: [segment(prefix), segment('z', true), segment('M'), segment('w', true), segment(suffix)],
  });
});

test('701 combined graphemes use only common prefix and suffix and mark the whole middle', () => {
  const prefix = 'a'.repeat(174), suffix = 'b'.repeat(173);
  assert.deepEqual(computeInlineDiff(`${prefix}axMy${suffix}`, `${prefix}zMw${suffix}`), {
    oldSegments: [segment(prefix), segment('axMy', true), segment(suffix)],
    newSegments: [segment(prefix), segment('zMw', true), segment(suffix)],
  });
});

test('the 700 threshold counts graphemes rather than UTF-16 units or Unicode scalars', () => {
  const prefix = '👨‍👩‍👧‍👦'.repeat(174), suffix = 'e\u0301'.repeat(173);
  assert.deepEqual(computeInlineDiff(`${prefix}xMy${suffix}`, `${prefix}zMw${suffix}`), {
    oldSegments: [segment(prefix), segment('x', true), segment('M'), segment('y', true), segment(suffix)],
    newSegments: [segment(prefix), segment('z', true), segment('M'), segment('w', true), segment(suffix)],
  });
});

test('long canonical prefixes and suffixes preserve their respective raw spellings', () => {
  const oldPrefix = 'e\u0301'.repeat(180), newPrefix = 'é'.repeat(180);
  const oldSuffix = '가'.repeat(180), newSuffix = '가'.repeat(180);
  assert.deepEqual(computeInlineDiff(`${oldPrefix}old${oldSuffix}`, `${newPrefix}new${newSuffix}`), {
    oldSegments: [segment(oldPrefix), segment('old', true), segment(oldSuffix)],
    newSegments: [segment(newPrefix), segment('new', true), segment(newSuffix)],
  });
});

test('long prefix and suffix never overlap or produce empty middle segments', () => {
  const shared = 'a'.repeat(701);
  assert.deepEqual(computeInlineDiff(shared, `${shared}Z`), {
    oldSegments: [segment(shared)], newSegments: [segment(shared), segment('Z', true)],
  });
  assert.deepEqual(computeInlineDiff(`Z${shared}`, shared), {
    oldSegments: [segment('Z', true), segment(shared)], newSegments: [segment(shared)],
  });
  assert.deepEqual(computeInlineDiff('', shared), { oldSegments: [], newSegments: [segment(shared, true)] });
});

test('non-equivalent inputs reconstruct both originals and contain only merged nonempty segments', () => {
  const alphabet = ['a', 'b', 'é', 'e\u0301', '👩‍🚀', '\r\n', '\t'];
  let seed = 907;
  const next = () => { seed = (seed * 48271) % 2147483647; return seed; };
  for (let sample = 0; sample < 180; sample += 1) {
    const make = () => Array.from({ length: next() % 20 }, () => alphabet[next() % alphabet.length]).join('');
    const oldText = make(), newText = make();
    if (oldText.normalize('NFC') === newText.normalize('NFC')) continue;
    const result = computeInlineDiff(oldText, newText);
    assert.equal(texts(result.oldSegments), oldText);
    assert.equal(texts(result.newSegments), newText);
    for (const segments of [result.oldSegments, result.newSegments]) {
      for (let index = 0; index < segments.length; index += 1) {
        assert.notEqual(segments[index].text, '');
        if (index) assert.notEqual(segments[index - 1].isChanged, segments[index].isChanged);
      }
    }
  }
});
