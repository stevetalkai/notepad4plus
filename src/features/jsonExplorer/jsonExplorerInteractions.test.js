import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { installJSONExplorerClipboard, runJSONExplorerClipboardCommand } from './jsonExplorerClipboard.js';

test('explicit browser and native Copy share one write, refuse mixed selection and ignore errors after unmount', async () => {
  const listeners = new Map(), writes = [], errors = [], anchor = { nodeType: 3 }, focus = { nodeType: 3 };
  const selection = { anchorNode: anchor, focusNode: focus, isCollapsed: false, rangeCount: 1, toString: () => 'selected text' };
  const page = { getSelection: () => selection, activeElement: { closest: () => null, matches: () => false }, contains: node => node === host,
    addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) };
  const host = { ownerDocument: page, isConnected: true, matches: () => true, contains: node => [host, anchor, focus].includes(node) };
  anchor.parentElement = { closest: () => host };
  let reject;
  const platform = { writeClipboardText: request => { writes.push(request); return new Promise((_, no) => { reject = no; }); } };
  const remove = installJSONExplorerClipboard(host, platform, error => errors.push(error));
  assert.deepEqual(writes, []);
  const event = { defaultPrevented: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
  listeners.get('copy')(event);
  const pending = runJSONExplorerClipboardCommand({ id: 'copy', platform, root: page }); await Promise.resolve();
  assert.equal(writes.length, 1); assert.deepEqual(writes[0], { text: 'selected text', columnBlockLineCount: null });
  assert.equal(event.prevented, true); assert.equal(event.stopped, true);
  remove(); reject({ code: 'clipboardWrite' }); await assert.rejects(pending); await Promise.resolve();
  assert.deepEqual(errors, []); assert.equal(listeners.size, 0);
  selection.focusNode = {};
  assert.equal(await runJSONExplorerClipboardCommand({ id: 'copy', platform, root: page }), false);
  assert.equal(await runJSONExplorerClipboardCommand({ id: 'paste', platform, root: page }), false);
  assert.equal(writes.length, 1);
});

test('actual resize hook preserves independent widths, clamps drag bounds and removes window handlers on cancel or unmount', async () => {
  const slots = [], listeners = new Map(), classes = new Set(); let cursor = 0, effect, result;
  const hooks = {
    useState(initial) { const index = cursor++; slots[index] ??= { value: initial }; return [slots[index].value, next => { slots[index].value = typeof next === 'function' ? next(slots[index].value) : next; }]; },
    useRef(initial) { return slots[cursor++] ??= { current: initial }; }, useCallback: callback => callback,
    useEffect(setup) { effect ??= setup(); },
  };
  const module = { exports: {} }, window = { addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) };
  const document = { documentElement: { classList: { add: name => classes.add(name), remove: name => classes.delete(name) } } };
  const code = await transform(await readFile(new URL('./useJSONColumnResize.js', import.meta.url), 'utf8'), { format: 'cjs' });
  new vm.Script(code.code).runInNewContext({ module, exports: module.exports, window, document,
    require: name => { assert.equal(name, 'react'); return hooks; } });
  const render = () => { cursor = 0; result = module.exports.useJSONColumnResize(); return result; };
  render(); assert.equal(result.widthFor('root'), 230); assert.equal(result.widthFor('value', 280), 280);
  result.setColumnWidth('root', 260); render(); assert.equal(result.widthFor('root'), 260); assert.equal(result.widthFor('value', 280), 280);
  result.beginColumnResize({ button: 0, clientX: 100, preventDefault() {}, stopPropagation() {} }, 'root', 260);
  listeners.get('pointermove')({ clientX: 2000, preventDefault() {} }); render(); assert.equal(result.widthFor('root'), 640);
  listeners.get('pointermove')({ clientX: -2000, preventDefault() {} }); render(); assert.equal(result.widthFor('root'), 150);
  listeners.get('pointercancel')(); render(); assert.equal(result.activeColumnKey, ''); assert.equal(listeners.size, 0); assert.equal(classes.size, 0);
  result.resetColumnWidth('root'); render(); assert.equal(result.widthFor('root'), 230);
  result.beginColumnResize({ button: 0, clientX: 100, preventDefault() {}, stopPropagation() {} }, 'value', 280);
  effect(); assert.equal(listeners.size, 0); assert.equal(classes.size, 0);
});
