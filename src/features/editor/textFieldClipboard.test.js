import test from 'node:test';
import assert from 'node:assert/strict';
import { runTextFieldClipboardCommand } from './textFieldClipboard.js';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture(tagName = 'INPUT') {
  const state = { writes: [], reads: 0, events: [], replacements: [], classes: '', host: null };
  const target = {
    tagName, value: 'alpha beta', selectionStart: 2, selectionEnd: 5, selectionDirection: 'forward',
    isConnected: true, disabled: false, readOnly: false,
    getAttribute: () => state.classes, closest: () => state.host,
    setRangeText(text, start, end, mode) {
      state.replacements.push({ text, start, end, mode });
      this.value = this.value.slice(0, start) + text + this.value.slice(end);
      this.selectionStart = this.selectionEnd = start + text.length;
    },
    dispatchEvent: (event) => { state.events.push(event); return true; },
    focus() { throw Error('Clipboard commands must not move focus'); },
  };
  const platform = {
    async writeClipboardText(payload) { state.writes.push(payload); },
    async readClipboardText() { state.reads += 1; return { text: 'one\ntwo', columnBlockLineCount: 2 }; },
  };
  return { state, target, platform,
    run: (id) => runTextFieldClipboardCommand({ id, target, platform }) };
}

test('unrelated commands, contenteditable nodes and fields without text selections are not handled', async () => {
  assert.equal(await runTextFieldClipboardCommand({ id: 'undo' }), false);
  for (const target of [null, { tagName: 'DIV', selectionStart: 1, selectionEnd: 2 },
    { tagName: 'INPUT', selectionStart: null, selectionEnd: null }]) {
    assert.equal(await runTextFieldClipboardCommand({ id: 'paste', target }), false);
  }
});

test('Monaco body inputareas are excluded while its find fields remain available', async () => {
  const body = fixture('TEXTAREA');
  body.state.classes = 'inputarea native-edit-context';
  body.state.host = {};
  assert.equal(await body.run('paste'), false);
  assert.equal(body.state.reads, 0);
  const search = fixture();
  search.state.classes = 'input empty';
  search.state.host = {};
  assert.equal(await search.run('copy'), true);
  assert.deepEqual(search.state.writes, [{ text: 'pha' }]);
  const outside = fixture('TEXTAREA');
  outside.state.classes = 'inputarea';
  assert.equal(await outside.run('copy'), true);
});

test('plain text fields copy only their selection, without events or column metadata', async () => {
  for (const tagName of ['INPUT', 'TEXTAREA']) {
    const f = fixture(tagName);
    await f.run('copy');
    assert.deepEqual(f.state.writes, [{ text: 'pha' }]);
    assert.equal(f.target.value, 'alpha beta');
    assert.deepEqual(f.state.events, []);
    assert.deepEqual(f.state.replacements, []);
  }
});

test('an empty field selection does not replace the clipboard or change the value', async () => {
  for (const id of ['copy', 'cut']) {
    const f = fixture();
    f.target.selectionEnd = f.target.selectionStart;
    assert.equal(await f.run(id), true);
    assert.deepEqual(f.state.writes, []);
    assert.deepEqual(f.state.events, []);
  }
});

test('read-only fields allow copying while unavailable fields reject edits before native requests', async () => {
  const copy = fixture();
  copy.target.readOnly = true;
  await copy.run('copy');
  assert.deepEqual(copy.state.writes, [{ text: 'pha' }]);
  for (const flag of ['disabled', 'readOnly', 'isConnected']) {
    for (const id of ['cut', 'paste']) {
      const f = fixture();
      f.target[flag] = flag !== 'isConnected';
      await assert.rejects(f.run(id), { code: 'editorUnavailable' });
      assert.equal(f.state.reads, 0);
      assert.deepEqual(f.state.writes, []);
      assert.deepEqual(f.state.replacements, []);
    }
  }
});

test('cut waits for a successful write and dispatches one bubbling input event', async () => {
  const f = fixture();
  const pending = deferred();
  f.platform.writeClipboardText = async (payload) => { f.state.writes.push(payload); await pending.promise; };
  const cut = f.run('cut');
  assert.equal(f.target.value, 'alpha beta');
  assert.deepEqual(f.state.replacements, []);
  pending.resolve();
  assert.equal(await cut, true);
  assert.deepEqual(f.state.writes, [{ text: 'pha' }]);
  assert.equal(f.target.value, 'al beta');
  assert.equal(f.target.selectionStart, 2);
  assert.equal(f.target.selectionEnd, 2);
  assert.deepEqual(f.state.replacements, [{ text: '', start: 2, end: 5, mode: 'end' }]);
  assert.equal(f.state.events.length, 1);
  assert.equal(f.state.events[0].type, 'input');
  assert.equal(f.state.events[0].bubbles, true);
});

test('textarea pastes marked clipboard contents as ordinary text, preserving existing surrounding text', async () => {
  const f = fixture('TEXTAREA');
  assert.equal(await f.run('paste'), true);
  assert.equal(f.target.value, 'alone\ntwo beta');
  assert.deepEqual(f.state.replacements, [{ text: 'one\ntwo', start: 2, end: 5, mode: 'end' }]);
  assert.equal(f.state.events.length, 1);
  assert.equal(f.state.events[0].bubbles, true);
});

test('input events use the field document event constructor when present', async () => {
  const f = fixture();
  class OwnerEvent extends Event {}
  f.target.ownerDocument = { defaultView: { Event: OwnerEvent } };
  await f.run('paste');
  assert.ok(f.state.events[0] instanceof OwnerEvent);
});

test('an empty clipboard does not remove a field selection or dispatch an input event', async () => {
  const f = fixture();
  f.platform.readClipboardText = async () => ({ text: '' });
  assert.equal(await f.run('paste'), true);
  assert.equal(f.target.value, 'alpha beta');
  assert.deepEqual(f.state.replacements, []);
  assert.deepEqual(f.state.events, []);
});

test('native clipboard failures leave field contents unchanged and preserve the original error', async () => {
  for (const id of ['cut', 'paste']) {
    const f = fixture();
    const error = { code: id === 'cut' ? 'clipboardWrite' : 'clipboardRead' };
    f.platform[id === 'cut' ? 'writeClipboardText' : 'readClipboardText'] = async () => { throw error; };
    await assert.rejects(f.run(id), (actual) => actual === error);
    assert.equal(f.target.value, 'alpha beta');
    assert.deepEqual(f.state.replacements, []);
    assert.deepEqual(f.state.events, []);
  }
});

test('pending field cuts and pastes reject detached, edited, moved or unavailable targets', async () => {
  for (const change of [
    (target) => { target.isConnected = false; },
    (target) => { target.value += 'new'; },
    (target) => { target.selectionStart += 1; },
    (target) => { target.selectionEnd += 1; },
    (target) => { target.selectionDirection = 'backward'; },
    (target) => { target.disabled = true; },
    (target) => { target.readOnly = true; },
  ]) {
    for (const id of ['cut', 'paste']) {
      const f = fixture();
      const pending = deferred();
      f.platform[id === 'cut' ? 'writeClipboardText' : 'readClipboardText'] = () => pending.promise;
      const operation = f.run(id);
      change(f.target);
      const valueAfterChange = f.target.value;
      pending.resolve({ text: 'replace' });
      await assert.rejects(operation, { code: 'clipboardTargetChanged' });
      assert.equal(f.target.value, valueAfterChange);
      assert.deepEqual(f.state.replacements, []);
      assert.deepEqual(f.state.events, []);
    }
  }
});

test('pending field edits are cancelled when focus leaves the originally focused input', async () => {
  for (const id of ['cut', 'paste']) {
    const f = fixture();
    const pending = deferred();
    f.target.ownerDocument = { activeElement: f.target };
    f.platform[id === 'cut' ? 'writeClipboardText' : 'readClipboardText'] = () => pending.promise;
    const operation = f.run(id);
    f.target.ownerDocument.activeElement = { tagName: 'INPUT' };
    pending.resolve({ text: 'replace' });
    await assert.rejects(operation, { code: 'clipboardTargetChanged' });
    assert.equal(f.target.value, 'alpha beta');
    assert.deepEqual(f.state.replacements, []);
    assert.deepEqual(f.state.events, []);
  }
});

test('successful field edits retain their original focus without calling focus', async () => {
  const f = fixture();
  f.target.ownerDocument = { activeElement: f.target };
  await f.run('paste');
  assert.equal(f.target.value, 'alone\ntwo beta');
  assert.equal(f.target.ownerDocument.activeElement, f.target);
});

test('copying does not restore input focus after the native write finishes', async () => {
  const f = fixture();
  const pending = deferred();
  f.target.ownerDocument = { activeElement: f.target };
  f.platform.writeClipboardText = () => pending.promise;
  const copy = f.run('copy');
  const other = {};
  f.target.ownerDocument.activeElement = other;
  pending.resolve();
  assert.equal(await copy, true);
  assert.equal(f.target.ownerDocument.activeElement, other);
  assert.deepEqual(f.state.events, []);
});
