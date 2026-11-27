import test from 'node:test';
import assert from 'node:assert/strict';
import { unicodeCaseFold, unicodeCaseInsensitiveContains,
  UNICODE_CASE_FOLD_VERSION, UNICODE_CASE_FOLD_SOURCE_SHA256 } from './unicodeCaseFold.js';

// Foundation localizedCaseInsensitiveContains corpus, macOS development host,
// 2026-10-04; generated with Swift/Foundation, not inferred from JS lowercasing.
const foundationCorpus = [
  ['Straße.txt', 'STRASSE', true], ['ẞ', 'ss', true], ['ß', 's', false],
  ['Straße', 'stras', false], ['ﬃ', 'ffi', true], ['ﬃ', 'f', false],
  ['İ', 'i', false], ['İ', 'i\u0307', true], ['ı', 'i', false],
  ['Σςσ', 'Σ', true], ['σ', 'ς', true], ['café', 'cafe', false],
  ['cafe\u0301', 'CAFÉ', true], ['J\u030c', 'ǰ', true], ['J\u030c', 'j', false],
  ['👨‍👩‍👧', '👩', true], ['é', '\u0301', false],
];

test('pinned official default full folding preserves expansions, sigma and canonical forms', () => {
  assert.equal(UNICODE_CASE_FOLD_VERSION, '17.0.0');
  assert.equal(UNICODE_CASE_FOLD_SOURCE_SHA256, 'ff8d8fefbf123574205085d6714c36149eb946d717a0c585c27f0f4ef58c4183');
  assert.equal(unicodeCaseFold('Straße ẞ ﬃ Σςσ'), 'strasse ss ffi σσσ');
  assert.equal(unicodeCaseFold('CAFE\u0301'), unicodeCaseFold('café'));
  assert.equal(unicodeCaseFold('İ'), 'i\u0307');
  assert.notEqual(unicodeCaseFold('İ'), unicodeCaseFold('i'));
  assert.equal(unicodeCaseFold('Ꭰꭰ'), 'ᎠᎠ');
});

test('search matches the measured Foundation corpus including complete expansion boundaries', () => {
  for (const [text, query, expected] of foundationCorpus) {
    assert.equal(unicodeCaseInsensitiveContains(text, query), expected, JSON.stringify([text, query]));
  }
});

test('search continues past a partial expansion to a later complete matching character', () => {
  assert.equal(unicodeCaseInsensitiveContains('ßs', 's'), true);
  assert.equal(unicodeCaseInsensitiveContains('sß', 's'), true);
  assert.equal(unicodeCaseInsensitiveContains('ßs', 'sss'), true);
  assert.equal(unicodeCaseInsensitiveContains('ßß', 'sss'), false);
  assert.equal(unicodeCaseInsensitiveContains('ﬃf', 'f'), true);
  assert.equal(unicodeCaseInsensitiveContains('İi', 'i'), true);
});

test('literal search preserves spaces, punctuation, accents and Unicode scalar boundaries', () => {
  assert.equal(unicodeCaseInsensitiveContains('report.txt', ' report'), false);
  assert.equal(unicodeCaseInsensitiveContains('report.txt', '*.txt'), false);
  assert.equal(unicodeCaseInsensitiveContains('report.txt', ''), true);
  assert.equal(unicodeCaseInsensitiveContains('é', 'e'), false);
  assert.equal(unicodeCaseInsensitiveContains('😀', '\ud83d'), false);
  assert.equal(unicodeCaseInsensitiveContains('a😀b', '😀'), true);
});

test('documented Unicode-version and substring differences are explicit rather than claimed equivalent', () => {
  // This host's Foundation reports false for these Deseret case pairs, whereas
  // the pinned Unicode 17 full-fold table (and native ICU) maps them together.
  assert.equal(unicodeCaseInsensitiveContains('𐐀', '𐐨'), true);
  // Minimal scalar-boundary matching does not implement Foundation's full
  // collation search. Foundation returns false for the first two and true for
  // the decomposed standalone accent; these deliberate limits are retained.
  assert.equal(unicodeCaseInsensitiveContains('👋🏽', '👋'), true);
  assert.equal(unicodeCaseInsensitiveContains('♥︎', '♥'), true);
  assert.equal(unicodeCaseInsensitiveContains('e\u0301', '\u0301'), false);
});
