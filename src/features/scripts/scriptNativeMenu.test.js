import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptNativeMenuEntries } from './scriptNativeMenu.js';
import { libraryUser } from './scriptLibraryTestSupport.js';
import { setLocale, getLocalePreference, SUPPORTED_LOCALES, t } from '../../i18n/zh-Hans.js';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transform } from 'esbuild';
import * as pinning from './scriptPinning.js';
import * as presentation from './scriptPluginPresentation.js';
import * as shortcuts from '../../platform/scriptShortcuts.js';

test('numbered native menu excludes non-pins and no-shortcut pins, but retains disabled numbered pins', () => {
  const plugins = [libraryUser('no'), libraryUser('no-slot', '', { isPinned: true }),
    libraryUser('nine', '', { name: 'app.save 中文🙂', isPinned: true, shortcutSlot: 9, isEnabled: false })];
  assert.deepEqual(scriptNativeMenuEntries({ ready: false, plugins }, true, false), []);
  const entries = scriptNativeMenuEntries({ ready: true, version: 'v1', plugins }, true, false, 'Linux');
  assert.equal(entries.length, 1); assert.equal(entries[0].slot, 9); assert.equal(entries[0].enabled, false);
  assert.ok(entries[0].title.includes('app.save 中文🙂')); assert.ok(entries[0].title.includes('Ctrl+Alt+9'));
});

test('native menu reflects real editor readiness and running state in every interface language', () => {
  const previous = getLocalePreference();
  try {
    const library = { ready: true, version: 'v1', plugins: [libraryUser('one', '', { name: 'User', isPinned: true, shortcutSlot: 1 })] };
    for (const { id } of SUPPORTED_LOCALES) {
      setLocale(id);
      const entries = scriptNativeMenuEntries(library, true, false, 'MacIntel');
      assert.equal(entries[0].title, t('app.pinned_script_with_shortcut', { name: 'User', shortcut: '⌘⌥1' }));
      assert.equal(entries[0].enabled, true);
      assert.equal(scriptNativeMenuEntries(library, false, false)[0].enabled, false);
      assert.equal(scriptNativeMenuEntries(library, true, true)[0].enabled, false);
    }
  } finally { setLocale(previous); }
});

test('menu-only title restrictions leave stored user names and complete Unicode characters intact', () => {
  const plugin = libraryUser('long', '', { name: '\u0000x\n\u0085\u009f'+ '🙂'.repeat(600), isPinned: true, shortcutSlot: 1 });
  const original = plugin.name;
  const [entry] = scriptNativeMenuEntries({ ready: true, version: 'v1', plugins: [plugin] }, true, false);
  assert.ok(!/\p{Cc}/u.test(entry.title));
  assert.equal(Array.from(entry.title).length, 512); assert.ok(!entry.title.includes('\uFFFD'));
  assert.equal(plugin.name, original);
});

test('failed native menu does not reopen its error when dialog readiness changes, and recovery permits new errors', async () => {
  const source = await readFile(new URL('./scriptNativeMenu.js', import.meta.url), 'utf8');
  const { code } = await transform(source, { format: 'cjs' });
  const refs = [], module = { exports: {} };
  let cursor = 0, dependencies, cleanup, effect;
  const react = {
    useRef(value) { return refs[cursor++] ??= { current: value }; },
    useEffect(callback, next) {
      if (!dependencies || next.some((value, i) => value !== dependencies[i])) {
        cleanup?.(); dependencies = next; effect = callback;
      }
    },
  };
  const imports = { react, '../../i18n/zh-Hans.js': { t }, './scriptPinning.js': pinning,
    './scriptPluginPresentation.js': presentation, '../../platform/scriptShortcuts.js': shortcuts };
  new vm.Script(code).runInNewContext({ module, exports: module.exports, navigator: { platform: 'MacIntel' },
    require: name => imports[name] });
  const failures = [], calls = [];
  let failing = true;
  const platform = { async setScriptMenu(entries) {
    calls.push(entries);
    if (failing) throw new Error('invalid numbered script menu');
  } };
  const library = { ready: true, version: 'v1', plugins: [1, 2].map(slot => libraryUser(`pin-${slot}`, '',
    { isPinned: true, shortcutSlot: slot })) };
  const render = async ready => {
    cursor = 0;
    module.exports.useScriptNativeMenu({ platform, library, ready, running: false, locale: 'zh-Hans',
      onError: failure => failures.push(failure) });
    if (effect) { const pending = effect; effect = null; cleanup = pending(); }
    await refs[0].current;
  };
  try {
    await render(true); await render(false); await render(true); await render(false); await render(true);
    assert.equal(calls.length, 5);
    assert.equal(failures.length, 1, 'opening and closing the error must not show it again');
    assert.equal(calls[0].length, 2, 'keep both confirmed pins');
    failing = false; await render(false);
    failing = true; await render(true);
    assert.equal(failures.length, 2, 'a new failure after actual recovery is reported');
  } finally { cleanup?.(); }
});
