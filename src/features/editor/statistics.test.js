import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { DocumentSession } from '../documents/DocumentSession.js';
import { documentText } from '../documents/formatOperations.js';
import { normalizedModel } from '../documents/undoableModelTestSupport.js';
import { attachBufferFormatting } from './bufferFormatting.js';
import { getDocumentStatistics, getSelectionStatistics, invalidateDocumentStatistics } from './statistics.js';

function document(text) {
  let reads = 0;
  const session = new DocumentSession({ platform: {}, createBuffer: (file) => {
    const model = attachBufferFormatting(normalizedModel(file.text), file);
    const serialize = model.serializeText;
    model.serializeText = (...args) => { reads += 1; return serialize(...args); };
    let version = 1;
    model.onDidChangeContent(() => { version += 1; });
    model.getVersionId = () => version;
    return model;
  } });
  session.add({ id: 'generated', name: 'generated.txt', text });
  return { session, model: session.getBuffer('generated'), reads: () => reads };
}

test('visible character totals match Swift for emoji families, skin tones, flags, combining marks and raw CRLF', (t) => {
  // Expected values were checked with main's Swift String.count/filter/split.
  const text = 'A👨‍👩‍👧‍👦 👍🏽e\u0301🇨🇳\r\n中\rB\n';
  const h = document(text); t.after(() => h.session.dispose());
  assert.deepEqual(getDocumentStatistics(h.model), {
    characters: 11, charactersNoSpaces: 7, words: 4, lines: 3, totalChars: 29,
  });
  assert.equal(documentText(h.session.entries.get('generated')), text);
  assert.equal(h.model.getLineCount(), 4);
});

test('Swift whitespace semantics use the first scalar of a visible character, including combining whitespace and NEL', (t) => {
  const h = document(' \u0301A\u0085B\uFEFFC\u200BD\u00A0\t\n'); t.after(() => h.session.dispose());
  assert.deepEqual(getDocumentStatistics(h.model), {
    characters: 11, charactersNoSpaces: 6, words: 2, lines: 2, totalChars: 12,
  });
});

test('empty, CR-only and mixed newline line counts follow the raw macOS popover rule', (t) => {
  const samples = [
    ['', { characters: 0, charactersNoSpaces: 0, words: 0, lines: 1, totalChars: 0 }],
    ['first\rsecond\rthird', { characters: 18, charactersNoSpaces: 16, words: 3, lines: 1, totalChars: 18 }],
    ['alpha\r\nbeta\rgamma\n', { characters: 17, charactersNoSpaces: 14, words: 3, lines: 3, totalChars: 18 }],
  ];
  for (const [text, expected] of samples) {
    const h = document(text); t.after(() => h.session.dispose());
    assert.deepEqual(getDocumentStatistics(h.model), expected);
  }
});

test('primary and secondary views share one cached total while their primary selections retain independent UTF-16 statistics', (t) => {
  const h = document('👨‍👩‍👧‍👦 alpha\nbeta'); t.after(() => h.session.dispose());
  h.model.getValueInRange = (range) => range.text;
  const primary = { getModel: () => h.model, getSelection: () => ({ text: '👨‍👩‍👧‍👦 alpha' }) };
  const secondary = { getModel: () => h.model, getSelection: () => ({ text: 'beta' }) };
  const first = getDocumentStatistics(primary.getModel());
  for (let cursor = 1; cursor <= 6; cursor += 1) {
    assert.equal(getDocumentStatistics(secondary.getModel()), first);
    assert.deepEqual(getSelectionStatistics(primary.getModel(), primary.getSelection()), { selected: 17, selectionWords: 2 });
    assert.deepEqual(getSelectionStatistics(secondary.getModel(), secondary.getSelection()), { selected: 4, selectionWords: 1 });
  }
  assert.equal(h.reads(), 1);
});

test('selection words preserve main JavaScript whitespace rules without turning Chinese or punctuation into separate words', () => {
  const model = { getValueInRange: ({ text }) => text };
  assert.deepEqual(getSelectionStatistics(model, { text: ' \t中文,hello\r\nworld!  ' }), { selected: 20, selectionWords: 2 });
  assert.deepEqual(getSelectionStatistics(model, { text: '\u0085A\uFEFFB' }), { selected: 4, selectionWords: 2 });
  assert.deepEqual(getSelectionStatistics(model, { text: '' }), { selected: 0, selectionWords: 0 });
  assert.deepEqual(getSelectionStatistics(model, null), { selected: 0, selectionWords: 0 });
});

test('editing, undo and redo refresh totals once per version, including restored original mixed endings', (t) => {
  const original = 'old\rline\n';
  const h = document(original); t.after(() => h.session.dispose());
  const baseline = getDocumentStatistics(h.model);
  h.model.replaceUndoable('new 🙂\r\nlast\n', 'CRLF');
  // This is the same metadata update performed by history restoration.
  const entry = h.session.entries.get('generated');
  entry.metadata.eol = 'CRLF';
  entry.endings.set(h.model.getAlternativeVersionId(), 'CRLF');
  h.model.documentEnding = 'CRLF';
  const changed = getDocumentStatistics(h.model);
  assert.equal(changed.characters, 11);
  assert.equal(changed.totalChars, 13);
  assert.equal(getDocumentStatistics(h.model), changed);
  assert.equal(h.model.undo(), true);
  assert.deepEqual(getDocumentStatistics(h.model), baseline);
  assert.equal(documentText(entry), original);
  assert.equal(h.model.redo(), true);
  assert.deepEqual(getDocumentStatistics(h.model), changed);
  assert.equal(h.reads(), 5); // Four statistic scans plus the explicit raw-text assertion.
});

test('finalized mixed newline patterns can invalidate an early content-event result without changing model version or length', (t) => {
  const h = document('start\nend\nx\n'); t.after(() => h.session.dispose());
  getDocumentStatistics(h.model);
  let during;
  h.model.onDidChangeContent(() => { during = getDocumentStatistics(h.model); });
  h.model.replaceFromDisk('alpha\rbeta\ngamma\n', 'LF');
  assert.equal(during.lines, 4);
  assert.equal(getDocumentStatistics(h.model), during);
  invalidateDocumentStatistics(h.model);
  const finalized = getDocumentStatistics(h.model);
  assert.equal(finalized.lines, 3);
  assert.equal(finalized.totalChars, during.totalChars);
  assert.equal(getDocumentStatistics(h.model), finalized);
  assert.equal(h.reads(), 3);
});

test('both shared views finalize mixed endings once, and a later document revision finalizes them again', (t) => {
  const h = document('start\nend\nx\n'); t.after(() => h.session.dispose());
  const entry = h.session.entries.get('generated');
  getDocumentStatistics(h.model);
  let during;
  h.model.onDidChangeContent(() => { during = getDocumentStatistics(h.model); });
  const replace = (text, expectedLines) => {
    h.model.replaceFromDisk(text, 'LF');
    assert.equal(during.lines, 4);
    invalidateDocumentStatistics(h.model, entry.metadata.revision);
    const primary = getDocumentStatistics(h.model);
    assert.equal(primary.lines, expectedLines);
    const reads = h.reads();
    invalidateDocumentStatistics(h.model, entry.metadata.revision);
    assert.equal(getDocumentStatistics(h.model), primary);
    assert.equal(h.reads(), reads);
  };
  replace('alpha\rbeta\ngamma\n', 3);
  replace('delta\nsecond\rthird\n', 3);
  assert.equal(h.reads(), 5); // Initial scan, then one early and one finalized scan per replacement.
});

test('new revision or ending finalizes raw text even at the same model version, while unmarked invalidation remains forced', () => {
  let text = 'a\nb\n', reads = 0;
  const model = { documentEnding: 'LF', getVersionId: () => 1, getValueLength: () => 4,
    getDocumentText: () => { reads += 1; return text; } };
  getDocumentStatistics(model);
  invalidateDocumentStatistics(model, 10);
  const first = getDocumentStatistics(model);
  invalidateDocumentStatistics(model, 10);
  assert.equal(getDocumentStatistics(model), first);
  assert.equal(reads, 2);
  text = 'a\rb\n';
  invalidateDocumentStatistics(model, 11);
  assert.equal(getDocumentStatistics(model).lines, 2);
  assert.equal(reads, 3);
  model.documentEnding = 'CR'; text = 'a\rb\r';
  invalidateDocumentStatistics(model, 11);
  assert.equal(getDocumentStatistics(model).lines, 1);
  assert.equal(reads, 4);
  invalidateDocumentStatistics(model);
  getDocumentStatistics(model);
  assert.equal(reads, 5);
});

test('line-ending conversion and undo update raw line totals without changing the text or visible character count', (t) => {
  const h = document('a\nb\n'); t.after(() => h.session.dispose());
  const baseline = getDocumentStatistics(h.model);
  h.session.convertLineEnding('generated', 'CR');
  const converted = getDocumentStatistics(h.model);
  assert.equal(converted.lines, 1);
  assert.equal(converted.characters, baseline.characters);
  assert.equal(converted.totalChars, baseline.totalChars);
  assert.equal(h.model.getLineCount(), 3);
  assert.equal(h.model.undo(), true);
  assert.deepEqual(getDocumentStatistics(h.model), baseline);
});

test('raw document getters take precedence and distinct models never share cached totals even at the same version', () => {
  let reads = 0;
  const first = { getVersionId: () => 1, getAlternativeVersionId: () => 9,
    getDocumentText: () => { reads += 1; return 'e\u0301\r\n'; },
    getValue: () => { throw new Error('normalized text must not be read'); } };
  const second = { ...first, getDocumentText: () => 'unrelated' };
  assert.deepEqual(getDocumentStatistics(first), { characters: 2, charactersNoSpaces: 1, words: 1, lines: 2, totalChars: 4 });
  assert.equal(getDocumentStatistics(second).characters, 9);
  getDocumentStatistics(first);
  assert.equal(reads, 1);
  assert.equal(getDocumentStatistics({ isDisposed: () => true }).characters, 0);
});

test('long ASCII runs adjacent to combined Unicode characters keep exact visible and UTF-16 counts', (t) => {
  const h = document('x'.repeat(1_000_001) + '\u0301 🙂\r\n'); t.after(() => h.session.dispose());
  assert.deepEqual(getDocumentStatistics(h.model), {
    characters: 1_000_004, charactersNoSpaces: 1_000_002, words: 2, lines: 2, totalChars: 1_000_007,
  });
  getDocumentStatistics(h.model);
  assert.equal(h.reads(), 1);
});

test('without native Intl.Segmenter the module starts and streams accurate extended characters without changing global Intl', () => {
  const moduleUrl = new URL('./statistics.js', import.meta.url).href;
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
    Intl.Segmenter = undefined;
    const { getDocumentStatistics } = await import(${JSON.stringify(moduleUrl)});
    const texts = ['🇨🇳🇺🇸', 'क्ष', 'A👨‍👩‍👧‍👦 👍🏽e\\u0301🇨🇳\\r\\n中\\rB\\n',
      ' \\u0301A\\u0085B\\uFEFFC\\u200BD\\u00A0\\t\\n', 'x'.repeat(1_000_001) + '\\u0301 🙂\\r\\n'];
    let reads = 0;
    const totals = texts.map((text) => {
      const model = { getVersionId: () => 1, getDocumentText: () => { reads += 1; return text; } };
      const result = getDocumentStatistics(model);
      getDocumentStatistics(model);
      return result;
    });
    console.log(JSON.stringify({ totals, reads, nativeStillMissing: Intl.Segmenter === undefined }));
  `], { encoding: 'utf8' });
  const result = JSON.parse(output);
  assert.deepEqual(result.totals, [
    { characters: 2, charactersNoSpaces: 2, words: 1, lines: 1, totalChars: 8 },
    { characters: 1, charactersNoSpaces: 1, words: 1, lines: 1, totalChars: 3 },
    { characters: 11, charactersNoSpaces: 7, words: 4, lines: 3, totalChars: 29 },
    { characters: 11, charactersNoSpaces: 6, words: 2, lines: 2, totalChars: 12 },
    { characters: 1_000_004, charactersNoSpaces: 1_000_002, words: 2, lines: 2, totalChars: 1_000_007 },
  ]);
  assert.equal(result.reads, 5);
  assert.equal(result.nativeStillMissing, true);
});
