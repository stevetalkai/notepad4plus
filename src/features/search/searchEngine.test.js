import test from 'node:test';
import assert from 'node:assert/strict';
import { searchFixture, scheduledSearchFixture } from './searchEngineTestSupport.js';
import { resolveSearchRequest } from './searchMatchConfig.js';

const request = (query, extra = {}) => ({ query, matchCase: true, ...extra });
const multi = (mode = 'multiKeywordLine') => request('AI CLI', { mode });

test('preview chooses the first exact match and next/previous wrap selection', (t) => {
  const fixture = searchFixture('cat\ncat\ncat'); t.after(() => fixture.dispose());
  fixture.engine.preview(request('cat'));
  assert.equal(fixture.selection.startLineNumber, 1);
  fixture.engine.findPrevious(request('cat'));
  assert.equal(fixture.selection.startLineNumber, 3);
  fixture.engine.findNext(request('cat'));
  assert.equal(fixture.selection.startLineNumber, 1);
  fixture.engine.findNext(request('cat'));
  assert.equal(fixture.selection.startLineNumber, 2);
  fixture.engine.preview(request('cat'));
  assert.equal(fixture.last().currentMatch, 2);
  assert.equal(fixture.model.getValue(), 'cat\ncat\ncat');
});

test('previous without an exact selected result starts at the last match', (t) => {
  const fixture = searchFixture('ab ab'); t.after(() => fixture.dispose());
  fixture.editor.setSelection({ startLineNumber: 1, startColumn: 2, endLineNumber: 1, endColumn: 2 });
  fixture.engine.findPrevious(request('ab'));
  assert.equal(fixture.selection.startColumn, 4);
});

test('collect emits source ordered stable rows, total beyond 2000 and truncation without moving selection', (t) => {
  const fixture = searchFixture(Array.from({ length: 2003 }, (_, index) => `row${index}: target`).join('\n'));
  t.after(() => fixture.dispose());
  fixture.engine.collect(request('target'));
  const result = fixture.last('searchMatches');
  assert.equal(result.totalMatches, 2003);
  assert.equal(result.matches.length, 2000);
  assert.equal(result.isTruncated, true);
  assert.deepEqual(result.matches[0], { id: '1:7-13:0', lineNumber: 1,
    startColumn: 7, endColumn: 13, lineText: 'row0: target' });
  assert.equal(result.matches.at(-1).lineNumber, 2000);
  assert.equal(fixture.selections.length, 0);
  assert.equal(fixture.focusCount, 0);
  fixture.engine.collect(request('target'));
  assert.deepEqual(fixture.last('searchMatches').matches[0], result.matches[0]);
});

test('collect retains main multi-line result row length while keeping only its first source line', (t) => {
  const fixture = searchFixture('alpha\nbeta'); t.after(() => fixture.dispose());
  fixture.engine.collect(request('alpha\\nbeta', { isRegex: true }));
  assert.deepEqual(fixture.last('searchMatches').matches[0], { id: '1:1-11:0',
    lineNumber: 1, startColumn: 1, endColumn: 11, lineText: 'alpha' });
});

test('regex replaces capture references, full matches and literal dollars while ordinary modes keep text literal', async (t) => {
  const fixture = searchFixture('ab12 ab34'); t.after(() => fixture.dispose());
  fixture.engine.replaceOne(request('(ab)(\\d+)', { isRegex: true, replaceText: '$2:$1:$&:$$' }));
  assert.equal(fixture.model.getValue(), '12:ab:ab12:$ ab34');
  assert.equal(fixture.last().replacedCount, 1);
  const literal = searchFixture('cat cats'); t.after(() => literal.dispose());
  const resolved = resolveSearchRequest({ query: 'cat', replaceText: '$1$&$$', matchMode: 'startsWith' }).request;
  const result = await literal.engine.replaceAll(resolved);
  assert.deepEqual(result, { replacedCount: 2, cancelled: false });
  assert.equal(literal.model.getValue(), '$1$&$$ $1$&$$');
});

test('legacy wholeWord literal search escapes operators and retains literal replacement', (t) => {
  const fixture = searchFixture('a.b aXb'); t.after(() => fixture.dispose());
  fixture.engine.replaceOne(request('a.b', { wholeWord: true, replaceText: '$&' }));
  assert.equal(fixture.model.getValue(), '$& aXb');
});

test('replaceOne and complete multi-frame replaceAll each undo and redo as one operation', async (t) => {
  const fixture = scheduledSearchFixture('a\n'.repeat(501)); t.after(() => fixture.dispose());
  const promise = fixture.engine.replaceAll(request('a', { replaceText: 'longer' }));
  assert.equal(fixture.model.getValue().match(/longer/g).length, 250);
  assert.equal(fixture.frames.size, 1);
  fixture.runFrame();
  assert.equal(fixture.model.getValue().match(/longer/g).length, 500);
  fixture.runFrame();
  assert.deepEqual(await promise, { replacedCount: 501, cancelled: false });
  await fixture.model.undo();
  assert.equal(fixture.model.getValue(), 'a\n'.repeat(501));
  await fixture.model.redo();
  assert.equal(fixture.model.getValue(), 'longer\n'.repeat(501));
  fixture.engine.replaceOne(request('longer', { replaceText: 'b' }));
  await fixture.model.undo();
  assert.equal(fixture.model.getValue(), 'longer\n'.repeat(501));
});

test('zero-length regular expression matches replace at every line without infinite scanning', async (t) => {
  const fixture = searchFixture('one\ntwo'); t.after(() => fixture.dispose());
  await fixture.engine.replaceAll(request('^', { isRegex: true, replaceText: '>' }));
  assert.equal(fixture.model.getValue(), '>one\n>two');
});

test('invalid regular expression reports an error and never edits the Monaco model', async (t) => {
  const fixture = searchFixture('AI CLI'); t.after(() => fixture.dispose());
  fixture.engine.preview(multi());
  assert.equal(fixture.model.getAllDecorations().length, 2);
  fixture.engine.preview(request('[', { isRegex: true }));
  assert.equal(fixture.model.getAllDecorations().length, 0);
  assert.match(fixture.last('searchError').message, /regular expression/i);
  await fixture.engine.replaceAll(request('[', { isRegex: true, replaceText: 'oops' }));
  assert.equal(fixture.model.getValue(), 'AI CLI');
});

test('multi keyword modes produce one result per matching line or paragraph and reject replacement', async (t) => {
  const fixture = searchFixture('CLI then AI AI\nAI only\n\nAI tools\nCLI agents\n\nAI\n \t\nCLI');
  t.after(() => fixture.dispose());
  fixture.engine.collect(multi());
  assert.equal(fixture.last('searchMatches').totalMatches, 1);
  fixture.engine.collect(multi('multiKeywordParagraph'));
  assert.equal(fixture.last('searchMatches').totalMatches, 2);
  assert.deepEqual(fixture.last('searchMatches').matches.map((row) => row.lineNumber), [1, 4]);
  const before = fixture.model.getValue();
  fixture.engine.replaceOne({ ...multi(), replaceText: 'bad' });
  await fixture.engine.replaceAll({ ...multi('multiKeywordParagraph'), replaceText: 'bad' });
  assert.equal(fixture.last('searchError').localizationKey, 'app.search_multi_keyword_replace_disabled');
  assert.equal(fixture.model.getValue(), before);
});

test('keyword highlights retain the per-token allocation and 64 range cap on the selected paragraph', (t) => {
  const fixture = scheduledSearchFixture(`${'AI '.repeat(80)}\n${'CLI '.repeat(80)}\n\nAI CLI`);
  t.after(() => fixture.dispose());
  fixture.engine.preview(multi('multiKeywordParagraph'));
  assert.equal([...fixture.timers.values()][0].delay, 120);
  fixture.runTimer();
  const highlights = fixture.model.getAllDecorations();
  assert.equal(highlights.length, 64);
  assert.equal(highlights.filter((entry) => entry.range.startLineNumber === 1).length, 32);
  assert.equal(highlights.filter((entry) => entry.range.startLineNumber === 2).length, 32);
  fixture.engine.findNext(multi('multiKeywordParagraph'));
  assert.equal(fixture.selection.startLineNumber, 4);
  assert.equal(fixture.model.getAllDecorations().length, 2);
});

test('reveal clamps ranges, highlights a matching paragraph, and validates invalid requests', (t) => {
  const fixture = searchFixture('AI tools\nCLI agents'); t.after(() => fixture.dispose());
  fixture.engine.reveal({ lineNumber: 2, startColumn: 1, endColumn: 100,
    highlightMode: 'multiKeywordParagraph', highlightQuery: 'AI CLI', highlightMatchCase: true });
  assert.equal(fixture.selection.endColumn, 11);
  assert.equal(fixture.focusCount, 1);
  assert.equal(fixture.model.getAllDecorations().length, 2);
  fixture.engine.reveal({ lineNumber: 'bad', startColumn: 1 });
  assert.equal(fixture.last('searchError').localizationKey, 'app.search_error_invalid_reveal_request');
  fixture.engine.reveal({ lineNumber: 100, startColumn: 100, endColumn: -5 });
  assert.equal(fixture.selection.startLineNumber, 2);
  assert.equal(fixture.selection.startColumn, 11);
  assert.equal(fixture.selection.endColumn, 11);
  assert.equal(fixture.model.getAllDecorations().length, 0);
});
