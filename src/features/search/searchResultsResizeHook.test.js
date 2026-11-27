import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transform } from 'esbuild';

// Exercise the actual hook: an unchanged initial 220px height must still publish
// the measured range, otherwise its first End handler keeps the pre-mount 0px range.
async function fixture(parentHeight = 800) {
  const slots = [], listeners = new Map();
  let cursor = 0, pending = [], dirty = false, result, observerCallback;
  const window = {
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name) { listeners.delete(name); },
    ResizeObserver: class { constructor(callback) { observerCallback = callback; } observe() {} disconnect() { observerCallback = null; } },
  };
  const other = { getBoundingClientRect: () => ({ height: 60 }) };
  const parent = { clientHeight: parentHeight, children: [] };
  const host = { parentElement: parent, ownerDocument: { defaultView: window },
    getBoundingClientRect: () => ({ height: (result?.height ?? 220) + 18 }) };
  const editor = { getBoundingClientRect: () => ({ height: Math.max(0, parent.clientHeight - 60 - host.getBoundingClientRect().height) }) };
  host.previousElementSibling = editor; parent.children = [other, editor, host];
  const hooks = {
    useState(initial) {
      const index = cursor++, slot = slots[index] ??= { value: initial };
      return [slot.value, next => {
        const value = typeof next === 'function' ? next(slot.value) : next;
        if (!Object.is(value, slot.value)) { slot.value = value; dirty = true; }
      }];
    },
    useRef(initial) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useLayoutEffect(setup) {
      const index = cursor++, slot = slots[index] ??= {};
      if (!slot.mounted) pending.push(() => { slot.cleanup = setup(); slot.mounted = true; });
    },
  };
  const compiled = await transform(await readFile(new URL('./searchResultsResize.js', import.meta.url), 'utf8'), { format: 'cjs' });
  const module = { exports: {} };
  new vm.Script(compiled.code).runInContext(vm.createContext({ module, exports: module.exports,
    require: name => { assert.equal(name, 'react'); return hooks; } }));
  const render = () => {
    for (let attempt = 0; attempt < 10; attempt++) {
      cursor = 0; pending = []; dirty = false;
      result = module.exports.useSearchResultsResize({ current: host });
      pending.forEach(setup => setup());
      if (!dirty) return result;
    }
    throw new Error('Resize hook did not settle');
  };
  return { render, get result() { return result; }, parent, editor,
    updateObserver: () => observerCallback?.(), updateWindow: () => listeners.get('resize')?.(),
    unmount: () => slots.forEach(slot => slot.cleanup?.()), get listeners() { return listeners.size; } };
}

test('initial measured range is published even when the default panel height remains 220px; End reaches its maximum', async () => {
  const current = await fixture();
  try {
    assert.equal(current.render().height, 220);
    assert.equal(current.result.max, 626);
    current.result.onKeyDown({ key: 'End', preventDefault() {} }); current.render();
    assert.equal(current.result.height, 626);
    assert.equal(current.editor.getBoundingClientRect().height, 96);
  } finally { current.unmount(); }
  assert.equal(current.listeners, 0);
});

test('window shrink corrects an overflowing old panel before painting and observer updates give End the new range', async () => {
  const current = await fixture(200);
  try {
    current.render(); assert.equal(current.result.height, 26); assert.equal(current.result.max, 26);
    assert.equal(current.editor.getBoundingClientRect().height, 96);
    current.parent.clientHeight = 1000; current.updateObserver(); current.render();
    assert.equal(current.result.max, 826);
    current.result.onKeyDown({ key: 'End', preventDefault() {} }); current.render();
    assert.equal(current.result.height, 826);
    current.parent.clientHeight = 100; current.updateWindow(); current.render();
    assert.equal(current.result.height, 0); assert.equal(current.result.max, 0);
  } finally { current.unmount(); }
});
