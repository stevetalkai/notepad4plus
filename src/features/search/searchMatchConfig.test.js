import test from 'node:test';
import assert from 'node:assert/strict';
import { SEARCH_MATCH_MODES, resolveSearchRequest } from './searchMatchConfig.js';
import { searchFixture } from './searchEngineTestSupport.js';

test('nine modes preserve the fixed main Swift query patterns and literal replacement policy', () => {
  const queries = ['A.+', 'A\\.\\+\\w*', '\\w*A\\.\\+', '\\bA\\.\\+\\b',
    '^\\s*A\\.\\+', 'A\\.\\+\\s*$', '^\\s*A\\.\\+\\s*$', 'A.+ B', 'A.+ B'];
  for (const [index, matchMode] of SEARCH_MATCH_MODES.entries()) {
    const multi = index >= 7;
    const result = resolveSearchRequest({ query: multi ? 'A.+ B' : 'A.+',
      replaceText: '$1$&$$', matchCase: true, matchMode });
    assert.deepEqual(result, { valid: true, request: { query: queries[index],
      replaceText: '$1$&$$', isRegex: !multi && index !== 0, matchCase: true,
      wholeWord: false, mode: multi ? matchMode : 'standard', usesRegexReplacement: false } });
  }
});

test('advanced regular expression overrides each selected mode, including both multi keyword modes', () => {
  for (const matchMode of SEARCH_MATCH_MODES) {
    assert.deepEqual(resolveSearchRequest({ query: '(a)', replaceText: '$1!',
      isRegex: true, matchMode }), { valid: true, request: { query: '(a)', replaceText: '$1!',
      isRegex: true, matchCase: false, wholeWord: false, mode: 'standard', usesRegexReplacement: true } });
  }
});

test('empty and invalid modes are explicit while query spaces are preserved exactly', () => {
  assert.deepEqual(resolveSearchRequest({ query: '' }), { valid: false, reason: 'emptyQuery' });
  assert.deepEqual(resolveSearchRequest({ query: 'a', matchMode: 'unknown' }), { valid: false, reason: 'invalidMode' });
  assert.equal(resolveSearchRequest({ query: '  a  ' }).request.query, '  a  ');
  assert.equal(resolveSearchRequest({ query: '   ' }).valid, true);
});

test('multi keyword limits count whitespace separated occurrences without deduplicating or sorting', () => {
  for (const matchMode of ['multiKeywordLine', 'multiKeywordParagraph']) {
    assert.deepEqual(resolveSearchRequest({ query: ' one ', matchMode }),
      { valid: false, reason: 'tooFewKeywords', count: 1, minimum: 2 });
    assert.deepEqual(resolveSearchRequest({ query: 'a b c d e f g h i', matchMode }),
      { valid: false, reason: 'tooManyKeywords', count: 9, maximum: 8 });
    assert.equal(resolveSearchRequest({ query: 'a a', matchMode }).valid, true);
    assert.equal(resolveSearchRequest({ query: 'a\tb\nc\rd e f g h', matchMode }).valid, true);
  }
});

test('all seven standard modes execute their original match boundaries on actual Monaco models', (t) => {
  const source = 'cat cats bobcat\n  cat  \ncatdog\nxcat\nonly cat\n  cats';
  const expected = {
    contains: ['cat', 'cat', 'cat', 'cat', 'cat', 'cat', 'cat', 'cat'],
    startsWith: ['cat', 'cats', 'cat', 'cat', 'catdog', 'cat', 'cat', 'cats'],
    endsWith: ['cat', 'cat', 'bobcat', 'cat', 'cat', 'xcat', 'cat', 'cat'],
    wholeWord: ['cat', 'cat', 'cat'],
    lineStartsWith: ['cat', '  cat', 'cat', '  cat'],
    lineEndsWith: ['cat', 'cat  ', 'cat', 'cat'],
    wholeLine: ['  cat  '],
  };
  for (const [matchMode, texts] of Object.entries(expected)) {
    const fixture = searchFixture(source); t.after(() => fixture.dispose());
    const request = resolveSearchRequest({ query: 'cat', matchMode }).request;
    fixture.engine.collect(request);
    const matches = fixture.model.findMatches(request.query, false, request.isRegex, false, null, false);
    assert.deepEqual(matches.map((match) => fixture.model.getValueInRange(match.range)), texts, matchMode);
    assert.equal(fixture.last().totalMatches, texts.length, matchMode);
  }
});
