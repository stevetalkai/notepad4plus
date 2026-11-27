import test from 'node:test';
import assert from 'node:assert/strict';
import { protectedSyntax } from './generate-monaco-swedish.mjs';

test('Swedish labels can change while repeated parameters and command targets stay exact', () => {
  const english = 'Open {0} then {1}; {0} again. [Find](command:editor.action.find) or [Help](https://example.org/help#find).';
  const swedish = 'Öppna {1} efter {0}; {0} igen. [Sök](command:editor.action.find) eller [Hjälp](https://example.org/help#find).';
  assert.deepEqual(protectedSyntax(swedish), protectedSyntax(english));
  assert.notDeepEqual(protectedSyntax(swedish.replace('; {0} igen', '; igen')), protectedSyntax(english));
});

test('syntax audit detects corrupted numbers, literal values, code, HTML and variables', () => {
  const source = 'Use 0 or 1000 with "normal", autoIndentOnPaste, `<div id="x">` and ${cursor}; <b>{0}</b>.';
  const original = protectedSyntax(source);
  for (const [from, to] of [
    ['1000', '100'], ['"normal"', '"vanlig"'], ['autoIndentOnPaste', 'autoIndentOnPasta'],
    ['`<div id="x">`', '`<div id="y">`'], ['<b>{0}</b>', '<i>{0}</i>'], ['${cursor}', '${markor}'],
  ]) assert.notDeepEqual(protectedSyntax(source.replace(from, to)), original, `${from} must be preserved`);
});

test('actual newlines differ from literal escaped line feeds and fenced examples remain intact', () => {
  const source = 'Example:\n```c\nchar* s="a\\nb";\n```\nUse `\\n`.';
  const swedish = 'Exempel:\n```c\nchar* s="a\\nb";\n```\nAnvänd `\\n`.';
  assert.deepEqual(protectedSyntax(swedish), protectedSyntax(source));
  assert.notDeepEqual(protectedSyntax(swedish.replace('\nUse', 'Use').replace('\nAnvänd', 'Använd')), protectedSyntax(source));
  assert.notDeepEqual(protectedSyntax(swedish.replace('a\\nb', 'a\nb')), protectedSyntax(source));
});

test('menu mnemonic can move and emphasis can translate without losing formatting', () => {
  const source = '&&Paste **all** but _not_ none';
  const swedish = 'Klistra &&in **allt** men _inte_ inget';
  assert.deepEqual(protectedSyntax(swedish), protectedSyntax(source));
  assert.notDeepEqual(protectedSyntax(swedish.replace('&&', '&')), protectedSyntax(source));
  assert.notDeepEqual(protectedSyntax(swedish.replace('_inte_', 'inte')), protectedSyntax(source));
});
