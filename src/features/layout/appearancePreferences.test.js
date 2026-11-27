import test from 'node:test';
import assert from 'node:assert/strict';
import { APPEARANCE_KEY, EDITOR_DEFAULTS, normalizeAppearance, readAppearance, writeAppearance, parseRulers } from './appearancePreferences.js';
import { editorPreferenceOptions } from '../editor/editorPreferences.js';
import { performanceOptions } from '../editor/performance.js';

function storage() {
  const data = new Map();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

test('old preferences retain explicit minimap and odd tab width; missing values use main defaults', () => {
  const local = storage();
  local.setItem(APPEARANCE_KEY, JSON.stringify({ minimap: true, tabSize: 3, sidebarWidth: 245.5, theme: 'dark' }));
  const restored = readAppearance(local);
  assert.equal(restored.minimap, true);
  assert.equal(restored.tabSize, 3);
  assert.equal(restored.sidebarWidth, 245.5);
  assert.equal(restored.theme, 'dark');
  assert.equal(restored.fontSize, 14);
  assert.equal(restored.autoSaveInterval, 30);
  assert.equal(readAppearance(storage()).minimap, false);
});

test('all editor preferences survive restart while column selection remains temporary', () => {
  const local = storage();
  const current = normalizeAppearance({ theme: 'dark', columnSelection: true, fontSize: 24, tabSize: 1,
    minimap: true, lineNumbers: false, renderWhitespace: 'boundary', autoSaveInterval: 10,
    stickyScroll: true, bracketPairColorization: false, autoClosingBrackets: false, indentGuides: false,
    cursorBlinking: 'solid', showRulers: true, rulers: [90, 110], scrollBeyondLastLine: false, fontLigatures: true });
  assert.equal(writeAppearance(local, current), true);
  assert.deepEqual(readAppearance(local), { ...current, columnSelection: false });
  assert.equal(JSON.parse(local.getItem(APPEARANCE_KEY)).columnSelection, undefined);
});

test('corrupt and unavailable preferences preserve source defaults without throwing', () => {
  for (const text of ['{broken', 'null', '[]', 'true']) {
    const local = { getItem: () => text };
    assert.equal(readAppearance(local, true).theme, 'dark');
    assert.equal(readAppearance(local).tabSize, 4);
  }
  assert.deepEqual(readAppearance({ getItem: () => { throw Error('disabled'); } }), readAppearance(null));
});

test('invalid preference types and ranges cannot produce unusable editor settings', () => {
  const next = normalizeAppearance({ fontSize: 999, tabSize: -1, autoSaveInterval: 1, rulers: [80, 80, -4, Infinity],
    lineNumbers: 'false', renderWhitespace: 'garbage', cursorBlinking: {}, sidebarWidth: NaN });
  assert.equal(next.fontSize, 48);
  assert.equal(next.tabSize, 1);
  assert.equal(next.autoSaveInterval, 30);
  assert.equal(next.lineNumbers, true);
  assert.equal(next.renderWhitespace, 'none');
  assert.equal(next.cursorBlinking, 'blink');
  assert.deepEqual(next.rulers, [80]);
});

test('ruler text follows main positive-integer, ordered-deduplication behavior', () => {
  assert.deepEqual(parseRulers(' 120, 80, 120, -4, 0, 1.5, 2e2, +90, bad, , 9007199254740993'), [120, 80, 90]);
  assert.deepEqual(parseRulers(''), []);
});

test('storage failure is reported without losing the current preferences or throwing', () => {
  const next = normalizeAppearance({ fontSize: 22, rulers: [70] });
  assert.equal(writeAppearance({ setItem: () => { throw Error('full'); } }, next), false);
  assert.equal(next.fontSize, 22);
  assert.deepEqual(next.rulers, [70]);
});

test('editor defaults restore main display and bracket behavior', () => {
  const options = editorPreferenceOptions();
  assert.equal(options.fontSize, 14);
  assert.equal(options.renderWhitespace, 'none');
  assert.equal(options.scrollBeyondLastLine, true);
  assert.equal(options.lineNumbers, 'on');
  assert.deepEqual(options.rulers, []);
  assert.equal(options.autoClosingBrackets, 'always');
  assert.equal(options.autoClosingQuotes, 'always');
  assert.equal(options.lineHeight, 0);
});

test('large document simplification does not erase saved font, ruler, or bracket preferences', () => {
  const preferences = normalizeAppearance({ fontSize: 48, showRulers: true, rulers: [80, 120],
    stickyScroll: true, bracketPairColorization: true, wordWrap: true, minimap: true,
    autoClosingBrackets: false, indentGuides: false });
  const large = { ...editorPreferenceOptions(preferences), ...performanceOptions(true, preferences) };
  assert.equal(large.fontSize, 48);
  assert.equal(large.wordWrap, 'off');
  assert.equal(large.stickyScroll.enabled, false);
  assert.equal(large.bracketPairColorization.enabled, false);
  assert.equal(large.minimap.enabled, true);
  assert.equal(large.autoClosingQuotes, 'never');
  assert.deepEqual(large.guides, { indentation: false, bracketPairs: false });
  assert.deepEqual(large.rulers, [{ column: 80 }, { column: 120 }]);
  const normal = performanceOptions(false, preferences);
  assert.equal(normal.wordWrap, 'on');
  assert.equal(normal.stickyScroll.enabled, true);
  assert.equal(normal.bracketPairColorization.enabled, true);
  assert.equal(preferences.fontSize, 48);
  assert.deepEqual(EDITOR_DEFAULTS.rulers, [80, 120]);
});
