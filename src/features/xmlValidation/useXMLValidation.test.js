import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { getStableResource } from '../editor/reactResourceLifetime.js';

test('XML hook uses the live split controller and latest blocker and survives StrictMode effect replay without losing its session owner', async () => {
  const references = [], effects = [], created = []; let referenceIndex = 0;
  class Controller {
    constructor(options) { this.options = options; this.subscribe = () => () => {}; this.getSnapshot = () => null;
      this.connect = () => {}; this.reconcile = () => {}; this.dispose = () => { this.disposed = true; }; created.push(this); }
  }
  const source = await readFile(new URL('./useXMLValidation.js', import.meta.url), 'utf8');
  const compiled = await transform(source, { format: 'cjs' });
  const modules = { react: { useRef(value) { return references[referenceIndex++] ??= { current: value }; },
    useSyncExternalStore: (_, get) => get(), useLayoutEffect: effect => effects.push(effect) },
    '../editor/runtime.js': { monaco: {} }, '../editor/reactResourceLifetime.js': { getStableResource },
    './XMLValidationController.js': { XMLValidationController: Controller } };
  const module = { exports: {} };
  new vm.Script(compiled.code).runInNewContext({ module, exports: module.exports,
    require(name) { assert.ok(name in modules); return modules[name]; } });
  const session = { platform: {} }, raw = { primaryEditor: { current: {} } }, wrapped = { controller: raw };
  const call = blocked => { referenceIndex = 0; effects.length = 0;
    return module.exports.useXMLValidation({ session, split: wrapped, getBlocked: () => blocked }); };
  const first = call(false); assert.equal(created[0].options.split, raw);
  const cleanup = effects[0](); cleanup(); const cleanupReplay = effects[0]();
  await Promise.resolve(); assert.equal(created[0].disposed, undefined);
  const second = call(true); assert.equal(second.controller, first.controller);
  assert.equal(first.controller.options.getBlocked(), true); assert.equal(created.length, 1);
  cleanupReplay(); await Promise.resolve(); assert.equal(created[0].disposed, true);
});
