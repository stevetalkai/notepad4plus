import test from 'node:test';
import assert from 'node:assert/strict';
import { applyLineEnding, detectLineEnding } from './lineEndings.js';

test('dominant line endings and ties match the main implementation', () => {
  for (const [text, ending] of [['', 'LF'], ['single', 'CRLF'], ['a\nb\n', 'LF'],
    ['a\rb\r', 'CR'], ['a\r\nb\n', 'CRLF'], ['a\rb\n', 'LF'], ['a\r\nb\rc\r', 'CR']]) {
    assert.equal(detectLineEnding(text), ending);
  }
});

test('conversion handles mixed endings without duplicating or losing empty lines', () => {
  const input = '中文\r\n\r第二行\n\n';
  assert.equal(applyLineEnding(input, 'LF'), '中文\n\n第二行\n\n');
  assert.equal(applyLineEnding(input, 'CRLF'), '中文\r\n\r\n第二行\r\n\r\n');
  assert.equal(applyLineEnding(input, 'CR'), '中文\r\r第二行\r\r');
});
