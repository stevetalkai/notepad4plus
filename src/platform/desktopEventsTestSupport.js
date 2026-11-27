import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import * as scriptShortcuts from './scriptShortcuts.js';
import * as searchShortcuts from './searchShortcuts.js';
import * as keyboardShortcuts from './keyboardShortcuts.js';
import * as shortcutEvent from './shortcutEvent.js';

const code = (await transform(await readFile(new URL('./useDesktopEvents.js', import.meta.url), 'utf8'), { format: 'cjs' })).code;
export async function desktopEventsFixture(platform, desktopAvailable, onAction) {
  const handlers = new Map(), calls = [], errors = [], removals = [];
  let cleanup, menu;
  const modules = {
    react: { useRef: value => ({ current: value }), useEffect: effect => { cleanup = effect(); } },
    './desktop.js': { desktopAvailable, desktop: { onMenu: async callback => { menu = callback; return () => removals.push('menu'); },
      onClose: async () => () => removals.push('close') } },
    './searchShortcuts.js': searchShortcuts, './scriptShortcuts.js': scriptShortcuts,
    './keyboardShortcuts.js': keyboardShortcuts,
    './shortcutEvent.js': shortcutEvent,
  };
  const module = { exports: {} };
  new vm.Script(code).runInContext(vm.createContext({ module, exports: module.exports, navigator: { platform },
    window: { addEventListener: (_type, callback) => handlers.set(callback, true),
      removeEventListener: (_type, callback) => handlers.delete(callback) },
    require: name => modules[name] }));
  module.exports.useDesktopEvents(id => { calls.push(id); return onAction?.(id); }, error => errors.push(error));
  await new Promise(resolve => setImmediate(resolve));
  const press = patch => {
    let prevented = 0;
    const event = { key: '9', code: 'Digit9', ctrlKey: !/Mac/.test(platform), metaKey: /Mac/.test(platform),
      altKey: true, shiftKey: false, isComposing: false, repeat: false, target: null,
      preventDefault: () => prevented++, stopPropagation() {}, ...patch };
    for (const handler of handlers.keys()) handler(event);
    return prevented;
  };
  return { calls, errors, press, menu: id => menu(id), close() {
    cleanup(); assert.equal(handlers.size, 0); assert.deepEqual(removals, ['menu', 'close']);
  } };
}
