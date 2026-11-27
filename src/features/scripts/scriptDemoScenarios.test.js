import assert from 'node:assert/strict';
import test from 'node:test';
import { getScriptDemoScenario } from './scriptDemoScenarios.js';
import { DEFAULT_SCRIPT_ID } from './scriptCatalog.js';

test('BOM, zero-width character, mixed EOL, escaped Unicode text and missing final newline are preserved', () => {
  const demo = id => getScriptDemoScenario({ id: `builtin.${id}`, kind: 'builtIn', category: 'general' });
  assert.equal(demo('remove-utf8-bom').inputText.codePointAt(0), 0xfeff);
  assert.equal(demo('xiaohongshu-copy-cleanup').inputText.includes('。\u200b\n'), true);
  assert.equal(demo('normalize-eol').inputText, 'service=sync\r\nretry=3\rtimeout=30\nendpoint=https://api.example.com/v1/sync\r\n');
  assert.equal(demo('unicode-unescape').inputText, String.raw`\u4e2d\u6587\u6807\u70b9\uff1a\u4f60\u597d\uff0c\u4e16\u754c\uff01`);
  assert.ok(!demo('ensure-final-newline').inputText.endsWith('\n'));
  assert.ok(demo('trim-trailing-whitespace').inputText.endsWith(' \t\n'));
});

test('user scripts and the editable default draft have no demo, while disabled built-ins retain their sample', () => {
  for (const id of [DEFAULT_SCRIPT_ID, 'user.saved', 'builtin.normalize-eol']) {
    assert.equal(getScriptDemoScenario({ id, kind: 'user', category: 'general', isEnabled: true }), null);
  }
  assert.equal(getScriptDemoScenario(null), null); assert.equal(getScriptDemoScenario(undefined), null);
  const enabled = { id: 'builtin.normalize-eol', kind: 'builtIn', category: 'general', isEnabled: true };
  assert.deepEqual(getScriptDemoScenario({ ...enabled, isEnabled: false }), getScriptDemoScenario(enabled));
});

test('sample records cannot be edited accidentally and a fallback record cannot affect a subsequent open', () => {
  const plugin = { id: 'builtin.normalize-eol', kind: 'builtIn', category: 'general' }, first = getScriptDemoScenario(plugin);
  assert.ok(Object.isFrozen(first)); assert.throws(() => { first.inputText = 'changed'; }, TypeError);
  assert.equal(getScriptDemoScenario(plugin).inputText, first.inputText);
  const fallback = getScriptDemoScenario({ ...plugin, id: 'builtin.future' });
  assert.ok(Object.isFrozen(fallback)); assert.throws(() => { fallback.fileName = 'wrong.txt'; }, TypeError);
  assert.equal(getScriptDemoScenario({ ...plugin, id: 'builtin.future' }).fileName, 'builtin.future.demo.txt');
});
