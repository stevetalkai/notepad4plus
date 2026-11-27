import test from 'node:test';
import assert from 'node:assert/strict';
import { convertIndentation } from './textTransforms.js';
import { languageForName, languageOptions, monacoLanguageId } from './languageCatalog.js';
import { isLargeModel, performanceOptions, LARGE_TEXT_LENGTH, LARGE_LINE_COUNT } from './performance.js';

test('indent conversion preserves mixed newlines, empty lines, interior whitespace and incomplete indentation', () => {
  const original = '    A  B\tC\r\n        D\n  E\r\t F\r\n\r';
  const converted = '\tA  B\tC\r\n\t\tD\n  E\r\t F\r\n\r';
  assert.equal(convertIndentation(original, 4, true), converted);
  assert.equal(convertIndentation(converted, 4, false), '    A  B\tC\r\n        D\n  E\r     F\r\n\r');
  assert.equal(convertIndentation(' \t  A\n\t \tB', 2, true), ' \t  A\n\t \tB');
  assert.equal(convertIndentation('\t\tA\tB\r\n', 8, false), ' '.repeat(16) + 'A\tB\r\n');
  assert.throws(() => convertIndentation(original, 3, true), (error) => error.code === 'indentation');
});

test('language follows main special filenames, Windows paths, extension aliases and unsupported fallbacks', () => {
  for (const [name, language] of [
    ['C:\\项目\\Dockerfile', 'dockerfile'], [' /project/.bashrc ', 'shell'], ['CMakeLists.txt', 'cmake'],
    ['.EDITORCONFIG', 'ini'], ['源文件.CXX', 'cpp'], ['config.JSONC', 'json'], ['entry.MJS', 'javascript'],
    ['document.plist', 'xml'], ['Untitled-1', 'plaintext'], ['.unknown', 'plaintext'], ['test.', 'plaintext'],
  ]) assert.equal(languageForName(name), language, name);
  assert.equal(new Set(languageOptions.map(([id]) => id)).size, 54);
  assert.equal(monacoLanguageId(languageForName('schema.proto')), 'proto');
});

test('large mode uses strict UTF-16 and line-count limits, and ignores disposed models', () => {
  const model = (length, lines, disposed = false) => ({ getValueLength: () => length, getLineCount: () => lines, isDisposed: () => disposed });
  assert.equal(isLargeModel(model(LARGE_TEXT_LENGTH, LARGE_LINE_COUNT)), false);
  assert.equal(isLargeModel(model(LARGE_TEXT_LENGTH + 1, 1)), true);
  assert.equal(isLargeModel(model(1, LARGE_LINE_COUNT + 1)), true);
  assert.equal(isLargeModel(model(('😀'.repeat(LARGE_TEXT_LENGTH / 2)).length, 1)), false);
  assert.equal(isLargeModel(model(LARGE_TEXT_LENGTH + 1, 1, true)), false);
  assert.equal(isLargeModel(null), false);
});

test('large display settings are temporary and normal mode restores the same preferences', () => {
  const preferences = { wordWrap: true, minimap: true, stickyScroll: true, bracketPairColorization: true };
  const large = performanceOptions(true, preferences);
  assert.equal(large.wordWrap, 'off');
  for (const key of ['folding', 'codeLens', 'selectionHighlight']) assert.equal(large[key], false);
  for (const key of ['stickyScroll', 'bracketPairColorization']) assert.equal(large[key].enabled, false);
  assert.equal(large.minimap.enabled, true);
  assert.equal(large.occurrencesHighlight, 'off');
  const restored = performanceOptions(false, preferences);
  assert.equal(restored.wordWrap, 'on');
  for (const key of ['minimap', 'stickyScroll', 'bracketPairColorization']) assert.equal(restored[key].enabled, true);
  assert.equal(restored.folding, true);
  assert.deepEqual(preferences, { wordWrap: true, minimap: true, stickyScroll: true, bracketPairColorization: true });
});

test('mixed original newlines and Monaco normalized text both participate in main large-mode limits', () => {
  const model = { isDisposed: () => false, getLineCount: () => 10,
    getValueLength: () => LARGE_TEXT_LENGTH, getDocumentLength: () => LARGE_TEXT_LENGTH + 1 };
  assert.equal(isLargeModel(model), true);
  model.getDocumentLength = () => LARGE_TEXT_LENGTH;
  assert.equal(isLargeModel(model), false);
  model.getValueLength = () => LARGE_TEXT_LENGTH + 1;
  model.getDocumentLength = () => LARGE_TEXT_LENGTH - 1;
  assert.equal(isLargeModel(model), true);
});
