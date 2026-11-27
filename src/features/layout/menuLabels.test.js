import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nativeMenuLabels } from '../../platform/menuLabels.js';
import { SUPPORTED_LOCALES, getLocalePreference, setLocale } from '../../i18n/zh-Hans.js';

test('each interface language provides every fixed native menu title', () => {
  const rust = readFileSync(new URL('../../../src-tauri/src/menu.rs', import.meta.url), 'utf8');
  const list = rust.match(/const LABEL_IDS:[\s\S]*?=\s*&\[([\s\S]*?)\];/)[1];
  const ids = [...list.matchAll(/"([\w-]+)"/g)].map((match) => match[1]).sort();
  const previous = getLocalePreference();
  try {
    for (const { id } of SUPPORTED_LOCALES) {
      setLocale(id);
      const labels = nativeMenuLabels();
      assert.deepEqual(Object.keys(labels).sort(), ids, id);
      for (const [command, title] of Object.entries(labels)) {
        assert.ok(title.trim() && !title.startsWith('app.') && !/[\u0000-\u001f\u007f]/u.test(title), `${id}/${command}: ${title}`);
      }
    }
  } finally { setLocale(previous); }
});
