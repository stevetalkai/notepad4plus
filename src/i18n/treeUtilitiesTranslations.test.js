import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOCALE_RESOURCES } from './resources.js';
import { SUPPORTED_LOCALES, getLocalePreference, setLocale } from './localeStore.js';
import { tForLocale, errorMessage } from './zh-Hans.js';

const tokens = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

test('tree utility originals retain attribution while the active file-manager label is a platform adaptation', () => {
  const mapping = JSON.parse(fs.readFileSync(new URL('./mainTranslations.json', import.meta.url), 'utf8'));
  for (const key of ['app.open_in_editor', 'app.reveal_in_finder', 'app.copy_file_path', 'app.copy_file_name', 'app.collapse_all']) {
    assert.deepEqual(mapping[key], { source: key, params: [] });
  }
  assert.equal(Object.hasOwn(mapping, 'app.reveal_in_file_manager'), false);
  for (const { id } of SUPPORTED_LOCALES) {
    assert.doesNotMatch(LOCALE_RESOURCES[id]['app.reveal_in_file_manager'], /finder/i, id);
    assert.deepEqual(tokens(LOCALE_RESOURCES[id]['app.reveal_in_file_manager']), [], id);
    if (id !== 'zh-Hans') {
      assert.match(LOCALE_RESOURCES[id]['app.reveal_in_finder'], /finder/i, id);
      assert.notEqual(LOCALE_RESOURCES[id]['app.reveal_in_file_manager'], LOCALE_RESOURCES['zh-Hans']['app.reveal_in_file_manager'], id);
    }
  }
});

test('tree utility request notices keep names literal and failures keep their cause once in every language', () => {
  const name = 'generated "$& 中文🙂".txt';
  const detail = 'generated-file-manager: cause $&';
  for (const { id } of SUPPORTED_LOCALES) {
    for (const key of ['app.workspace_reveal_requested', 'app.workspace_reveal_parent_requested']) {
      const message = tForLocale(id, key, { name });
      assert.equal(message.split(name).length, 2, `${id}: ${key}`);
      assert.deepEqual(tokens(message), [], `${id}: ${key}`);
    }
    for (const key of ['app.workspace_copy_failed', 'app.workspace_reveal_failed']) {
      const message = tForLocale(id, key, { detail });
      assert.equal(message.split(detail).length, 2, `${id}: ${key}`);
      assert.deepEqual(tokens(message), [], `${id}: ${key}`);
    }
    for (const key of ['app.workspace_file_path_copied', 'app.workspace_file_name_copied']) {
      assert.deepEqual(tokens(LOCALE_RESOURCES[id][key]), [], `${id}: ${key}`);
    }
  }
  assert.match(tForLocale('zh-Hans', 'app.workspace_reveal_requested', { name }), /^已请求/);
  assert.match(tForLocale('zh-Hans', 'app.workspace_reveal_parent_requested', { name }), /未请求选中该项/);
});

test('tree utility native failures append technical details once without parameter tokens', () => {
  const previous = getLocalePreference();
  const detail = 'generated-node: native cause';
  try {
    for (const { id } of SUPPORTED_LOCALES) {
      setLocale(id);
      for (const code of ['workspaceNodeTextEncoding', 'workspaceRevealUnavailable', 'workspaceNodeClipboardWrite']) {
        const key = `app.error.${code}`;
        assert.deepEqual(tokens(LOCALE_RESOURCES[id][key]), [], `${id}: ${code}`);
        const message = errorMessage({ code, detail });
        assert.equal(message, `${tForLocale(id, key)}\n${detail}`, `${id}: ${code}`);
        assert.equal(message.split(detail).length, 2, `${id}: ${code}`);
        if (id !== 'zh-Hans') assert.notEqual(LOCALE_RESOURCES[id][key], LOCALE_RESOURCES['zh-Hans'][key]);
      }
    }
    const copyError = tForLocale('zh-Hans', 'app.error.workspaceNodeClipboardWrite');
    assert.doesNotMatch(copyError, /剪切|复制未完成/);
    assert.match(copyError, /未确认写入成功/);
  } finally { setLocale(previous); }
});
