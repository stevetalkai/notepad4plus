import test from 'node:test';
import assert from 'node:assert/strict';
import { runClipboardCommand } from './clipboardOperations.js';

const selection = (line, start, end = start) => ({
  startLineNumber: line, startColumn: start, endLineNumber: line, endColumn: end,
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture(text = 'alpha\nbeta\ngamma', selections = [selection(1, 1)]) {
  const state = { text, selections, version: 1, disposed: false, readOnly: false, textFocus: true,
    writes: [], reads: 0, edits: [], undoStops: 0, focus: 0, editing: [], disposedListeners: 0 };
  const listeners = { model: new Set(), selection: new Set(), blur: new Set() };
  const line = (number) => state.text.split('\n')[number - 1] ?? '';
  const offset = (number, column) => state.text.split('\n').slice(0, number - 1)
    .reduce((sum, row) => sum + row.length + 1, 0) + column - 1;
  const model = {
    isDisposed: () => state.disposed, getVersionId: () => state.version,
    getLineCount: () => state.text.split('\n').length,
    getLineMaxColumn: (number) => line(number).length + 1,
    getValueInRange: (range) => state.text.slice(
      offset(range.startLineNumber, range.startColumn), offset(range.endLineNumber, range.endColumn)),
  };
  state.editorModel = model;
  const entry = { buffer: model, metadata: { revision: 0, readOnly: false, readOnlyInEditor: false, saving: false } };
  const subscribe = (kind, callback) => {
    listeners[kind].add(callback);
    return { dispose() { listeners[kind].delete(callback); state.disposedListeners += 1; } };
  };
  const editor = {
    getModel: () => state.editorModel, getSelections: () => state.selections,
    hasTextFocus: () => state.textFocus,
    getRawOptions: () => ({ readOnly: state.readOnly }), focus: () => { state.focus += 1; state.textFocus = true; },
    onDidChangeModel: (callback) => subscribe('model', callback),
    onDidChangeCursorSelection: (callback) => subscribe('selection', callback),
    onDidBlurEditorText: (callback) => subscribe('blur', callback),
    pushUndoStop: () => { state.undoStops += 1; },
    executeEdits: (source, edits) => {
      state.edits.push({ source, edits });
      const replacements = edits.map(({ range, text: replacement }) => ({ replacement,
        start: offset(range.startLineNumber, range.startColumn), end: offset(range.endLineNumber, range.endColumn) }));
      for (const { start, end, replacement } of replacements.sort((a, b) => b.start - a.start)) {
        state.text = state.text.slice(0, start) + replacement + state.text.slice(end);
      }
      state.version += 1;
      entry.metadata.revision += 1;
      return true;
    },
  };
  const session = {
    entries: new Map([['doc', entry]]), diskReads: new Set(), saves: new Map(), activeId: 'doc',
    startEditing: (id) => state.editing.push(id),
    platform: {
      async writeClipboardText(payload) { state.writes.push(payload); },
      async readClipboardText() { state.reads += 1; return { text: 'copied', columnBlockLineCount: 0 }; },
    },
  };
  return { state, session, editor, model, entry, listeners,
    run: (id, options = {}) => runClipboardCommand({ id, session, documentId: 'doc', editor, ...options }) };
}

test('unrelated commands do not inspect editor or session', async () => {
  assert.equal(await runClipboardCommand({ id: 'undo' }), false);
});

test('copying a cursor leaves the clipboard alone instead of copying its whole line', async () => {
  const f = fixture();
  assert.equal(await f.run('copy'), true);
  assert.equal(await f.run('cut'), true);
  assert.deepEqual(f.state.writes, []);
  assert.deepEqual(f.state.edits, []);
  assert.equal(f.state.text, 'alpha\nbeta\ngamma');
});

test('ordinary nonempty selections copy in selection order and omit empty cursors', async () => {
  const f = fixture(undefined, [selection(3, 1, 6), selection(2, 1), selection(1, 1, 6)]);
  await f.run('copy');
  assert.deepEqual(f.state.writes, [{ text: 'gamma\nalpha' }]);
  assert.deepEqual(f.state.edits, []);
  assert.equal(f.state.undoStops, 0);
  assert.equal(f.state.focus, 0);
  assert.deepEqual(f.state.editing, ['doc']);
});

test('column copy includes clipped short rows, blank rows and trailing spaces', async () => {
  const f = fixture('abcdef  \na\n\nuvwxyz ', [selection(4, 4, 8), selection(3, 1), selection(2, 2), selection(1, 4, 9)]);
  await f.run('copy', { isColumnSelectionMode: true });
  assert.deepEqual(f.state.writes, [{ text: 'def  \n\n\nxyz ', columnBlockLineCount: 4 }]);
});

test('copy remains available for a read-only document and never alters it', async () => {
  const f = fixture('alpha', [selection(1, 1, 6)]);
  f.state.readOnly = true;
  f.entry.metadata.readOnlyInEditor = true;
  await f.run('copy');
  assert.deepEqual(f.state.writes, [{ text: 'alpha' }]);
  assert.equal(f.state.text, 'alpha');
});

test('cut waits for successful clipboard writing, then removes only selected text in one undo group', async () => {
  const f = fixture('alpha\n\ngamma', [selection(1, 2, 5), selection(2, 1), selection(3, 2, 5)]);
  const pending = deferred();
  f.session.platform.writeClipboardText = async (payload) => {
    f.state.writes.push(payload); await pending.promise;
  };
  const cut = f.run('cut');
  assert.equal(f.state.text, 'alpha\n\ngamma');
  assert.deepEqual(f.state.edits, []);
  pending.resolve();
  assert.equal(await cut, true);
  assert.deepEqual(f.state.writes, [{ text: 'lph\namm' }]);
  assert.equal(f.state.text, 'aa\n\nga');
  assert.equal(f.state.edits.length, 1);
  assert.equal(f.state.edits[0].edits.length, 2);
  assert.equal(f.state.undoStops, 2);
  assert.equal(f.state.focus, 0);
  assert.deepEqual(f.state.editing, ['doc']);
  assert.equal(f.listeners.model.size + f.listeners.selection.size, 0);
});

test('clipboard failures propagate and never cut, paste, focus or create undo entries', async () => {
  for (const id of ['cut', 'paste']) {
    const f = fixture('alpha', [selection(1, 1, 6)]);
    const error = { code: id === 'cut' ? 'clipboardWrite' : 'clipboardRead' };
    f.session.platform[id === 'cut' ? 'writeClipboardText' : 'readClipboardText'] = async () => { throw error; };
    await assert.rejects(f.run(id), (actual) => actual === error);
    assert.equal(f.state.text, 'alpha');
    assert.deepEqual(f.state.edits, []);
    assert.equal(f.state.undoStops, 0);
    assert.equal(f.state.focus, 0);
    assert.equal(f.listeners.model.size + f.listeners.selection.size, 0);
  }
});

test('a marked block pastes from one column cursor into existing following lines', async () => {
  const f = fixture('abcd\na\nxyz', [selection(1, 3)]);
  f.session.platform.readClipboardText = async () => ({ text: 'one\n\nthree ', columnBlockLineCount: 3 });
  await f.run('paste', { isColumnSelectionMode: true });
  assert.equal(f.state.text, 'abonecd\na\nxythree z');
  assert.deepEqual(f.state.edits[0].edits.map(({ text }) => text), ['one', '', 'three ']);
  assert.equal(f.state.undoStops, 2);
});

test('unmarked multiline text remains one ordinary paste from a single cursor', async () => {
  const f = fixture('alpha', [selection(1, 3)]);
  f.session.platform.readClipboardText = async () => ({ text: 'one\ntwo', columnBlockLineCount: 0 });
  await f.run('paste', { isColumnSelectionMode: true });
  assert.equal(f.state.text, 'alone\ntwopha');
  assert.equal(f.state.edits[0].edits.length, 1);
});

test('plain clipboard lines distribute into matching column selections through the command', async () => {
  const f = fixture('aaaa\nbbbb\ncccc', [selection(3, 2), selection(2, 2), selection(1, 2)]);
  f.session.platform.readClipboardText = async () => ({ text: 'one\n\nthree\n' });
  await f.run('paste', { isColumnSelectionMode: true });
  assert.equal(f.state.text, 'aoneaaa\nbbbb\ncthreeccc');
});

test('an empty clipboard does not erase a selected range or add an undo entry', async () => {
  const f = fixture('alpha', [selection(1, 1, 6)]);
  f.session.platform.readClipboardText = async () => ({ text: '', columnBlockLineCount: 0 });
  assert.equal(await f.run('paste'), true);
  assert.equal(f.state.text, 'alpha');
  assert.deepEqual(f.state.edits, []);
  assert.equal(f.state.undoStops, 0);
});

test('unavailable and busy targets are rejected before accessing the clipboard', async () => {
  for (const [change, code] of [
    [(f) => f.session.entries.clear(), 'missingDocument'],
    [(f) => { f.session.disposed = true; }, 'missingDocument'],
    [(f) => { f.session.restoring = true; }, 'missingDocument'],
    [(f) => { f.state.editorModel = null; }, 'editorUnavailable'],
    [(f) => { f.entry.buffer = {}; }, 'editorUnavailable'],
    [(f) => { f.state.disposed = true; }, 'editorUnavailable'],
    [(f) => { f.state.readOnly = true; }, 'editorUnavailable'],
    [(f) => { f.entry.metadata.readOnlyInEditor = true; }, 'editorUnavailable'],
    [(f) => { f.entry.metadata.saving = true; }, 'documentBusy'],
    [(f) => f.session.saves.set('doc', {}), 'documentBusy'],
    [(f) => f.session.diskReads.add('doc'), 'documentBusy'],
  ]) {
    for (const id of ['cut', 'paste']) {
      const f = fixture('alpha', [selection(1, 1, 6)]);
      change(f);
      await assert.rejects(f.run(id), { code });
      assert.deepEqual(f.state.writes, []);
      assert.equal(f.state.reads, 0);
      assert.deepEqual(f.state.edits, []);
    }
  }
});

test('pending cuts and pastes refuse changed documents, text, selections or edit availability', async () => {
  for (const change of [
    (f) => f.session.entries.clear(),
    (f) => f.session.entries.set('doc', { ...f.entry }),
    (f) => { f.entry.buffer = {}; },
    (f) => { f.state.editorModel = {}; },
    (f) => { f.state.version += 1; },
    (f) => { f.entry.metadata.revision += 1; },
    (f) => { f.state.selections[0].startColumn += 1; },
    (f) => { f.state.readOnly = true; },
    (f) => { f.entry.metadata.readOnlyInEditor = true; },
    (f) => { f.entry.metadata.saving = true; },
    (f) => f.session.saves.set('doc', {}),
    (f) => f.session.diskReads.add('doc'),
    (f) => { f.session.disposed = true; },
    (f) => { f.session.restoring = true; },
    (f) => { f.state.disposed = true; },
  ]) {
    for (const id of ['cut', 'paste']) {
      const f = fixture('alpha', [selection(1, 1, 6)]);
      const pending = deferred();
      f.session.platform[id === 'cut' ? 'writeClipboardText' : 'readClipboardText'] = () => pending.promise;
      const operation = f.run(id);
      change(f);
      pending.resolve({ text: 'replace' });
      await assert.rejects(operation, { code: 'clipboardTargetChanged' });
      assert.equal(f.state.text, 'alpha');
      assert.deepEqual(f.state.edits, []);
      assert.equal(f.state.undoStops, 0);
      assert.equal(f.state.focus, 0);
      assert.equal(f.listeners.model.size + f.listeners.selection.size, 0);
    }
  }
});

test('switching away and back or moving a cursor back still cancels pending edits', async () => {
  for (const kind of ['model', 'selection']) {
    const f = fixture('alpha', [selection(1, 1, 6)]);
    const pending = deferred();
    f.session.platform.readClipboardText = () => pending.promise;
    const paste = f.run('paste');
    for (const callback of f.listeners[kind]) callback();
    pending.resolve({ text: 'replace' });
    await assert.rejects(paste, { code: 'clipboardTargetChanged' });
    assert.equal(f.state.text, 'alpha');
    assert.equal(f.state.undoStops, 0);
  }
});

test('a changed selection direction is detected even if its range is the same', async () => {
  const range = { ...selection(1, 1, 6), selectionStartLineNumber: 1,
    selectionStartColumn: 1, positionLineNumber: 1, positionColumn: 6 };
  const f = fixture('alpha', [range]);
  const pending = deferred();
  f.session.platform.readClipboardText = () => pending.promise;
  const paste = f.run('paste');
  range.selectionStartColumn = 6;
  range.positionColumn = 1;
  pending.resolve({ text: 'replace' });
  await assert.rejects(paste, { code: 'clipboardTargetChanged' });
  assert.equal(f.state.text, 'alpha');
});

test('the focused editor model defines a target independently of the primary active tab', async () => {
  const f = fixture('alpha', [selection(1, 1, 6)]);
  f.session.activeId = 'primary-other-document';
  await f.run('paste');
  assert.equal(f.state.text, 'copied');
});

test('copying while the editor changes does not focus or edit the new document', async () => {
  const f = fixture('alpha', [selection(1, 1, 6)]);
  const pending = deferred();
  f.session.platform.writeClipboardText = () => pending.promise;
  const copy = f.run('copy');
  f.state.editorModel = {};
  pending.resolve();
  assert.equal(await copy, true);
  assert.equal(f.state.focus, 0);
  assert.deepEqual(f.state.editing, []);
  assert.deepEqual(f.state.edits, []);
});

test('pending editor cuts and pastes are cancelled when text focus leaves the original editor', async () => {
  for (const id of ['cut', 'paste']) {
    for (const withEvent of [false, true]) {
      const f = fixture('alpha', [selection(1, 1, 6)]);
      const pending = deferred();
      f.session.platform[id === 'cut' ? 'writeClipboardText' : 'readClipboardText'] = () => pending.promise;
      const operation = f.run(id);
      f.state.textFocus = false;
      if (withEvent) for (const callback of f.listeners.blur) callback();
      pending.resolve({ text: 'replace' });
      await assert.rejects(operation, { code: 'clipboardTargetChanged' });
      assert.equal(f.state.text, 'alpha');
      assert.deepEqual(f.state.edits, []);
      assert.equal(f.state.focus, 0);
      assert.equal(f.listeners.blur.size, 0);
    }
  }
});

test('leaving and returning to editor text cancels pending edits even with unchanged ranges', async () => {
  const f = fixture('alpha', [selection(1, 1, 6)]);
  const pending = deferred();
  f.session.platform.readClipboardText = () => pending.promise;
  const paste = f.run('paste');
  for (const callback of f.listeners.blur) callback();
  pending.resolve({ text: 'replace' });
  await assert.rejects(paste, { code: 'clipboardTargetChanged' });
  assert.equal(f.state.text, 'alpha');
  assert.equal(f.listeners.blur.size, 0);
});

test('copy does not restore editor focus after a blur during native clipboard writing', async () => {
  const f = fixture('alpha', [selection(1, 1, 6)]);
  const pending = deferred();
  f.session.platform.writeClipboardText = () => pending.promise;
  const copy = f.run('copy');
  for (const callback of f.listeners.blur) callback();
  pending.resolve();
  assert.equal(await copy, true);
  assert.equal(f.state.focus, 0);
  assert.deepEqual(f.state.editing, []);
  assert.equal(f.listeners.blur.size, 0);
});

test('a context menu action beginning without text focus is allowed to complete', async () => {
  const f = fixture('alpha', [selection(1, 1, 6)]);
  f.state.textFocus = false;
  const pending = deferred();
  f.session.platform.readClipboardText = () => pending.promise;
  const paste = f.run('paste');
  assert.equal(f.listeners.blur.size, 1);
  pending.resolve({ text: 'replace' });
  assert.equal(await paste, true);
  assert.equal(f.state.text, 'replace');
  assert.equal(f.state.focus, 1);
});

test('toolbar cuts and pastes establish document focus before waiting and cancel when the user returns to search', async () => {
  for (const id of ['cut', 'paste']) {
    const f = fixture('alpha', [selection(1, 1, 6)]);
    f.state.textFocus = false;
    const pending = deferred();
    f.session.platform[id === 'cut' ? 'writeClipboardText' : 'readClipboardText'] = () => {
      assert.equal(f.state.textFocus, true);
      return pending.promise;
    };
    const operation = f.run(id);
    f.state.textFocus = false;
    for (const callback of f.listeners.blur) callback();
    pending.resolve({ text: 'replace' });
    await assert.rejects(operation, { code: 'clipboardTargetChanged' });
    assert.equal(f.state.text, 'alpha');
    assert.deepEqual(f.state.edits, []);
    assert.equal(f.state.textFocus, false);
    assert.equal(f.state.focus, 1);
  }
});

test('toolbar copy does not take focus back after the user leaves during clipboard writing', async () => {
  const f = fixture('alpha', [selection(1, 1, 6)]);
  f.state.textFocus = false;
  const pending = deferred();
  f.session.platform.writeClipboardText = () => pending.promise;
  const copy = f.run('copy');
  assert.equal(f.state.textFocus, true);
  f.state.textFocus = false;
  for (const callback of f.listeners.blur) callback();
  pending.resolve();
  assert.equal(await copy, true);
  assert.equal(f.state.textFocus, false);
  assert.equal(f.state.focus, 1);
  assert.deepEqual(f.state.editing, []);
});

test('an empty toolbar copy or cut does not move focus away from the current field', async () => {
  for (const id of ['copy', 'cut']) {
    const f = fixture('alpha', [selection(1, 3)]);
    f.state.textFocus = false;
    await f.run(id);
    assert.equal(f.state.textFocus, false);
    assert.equal(f.state.focus, 0);
    assert.deepEqual(f.state.writes, []);
  }
});

test('a read-only disk file permits in-memory copy, confirmed cut and paste with undo boundaries', async () => {
  const f = fixture('alpha', [selection(1, 2, 5)]);
  f.entry.metadata.readOnly = true;
  await f.run('copy');
  assert.deepEqual(f.state.writes, [{ text: 'lph' }]);
  assert.equal(f.state.text, 'alpha');
  const pending = deferred();
  f.session.platform.writeClipboardText = async (payload) => {
    f.state.writes.push(payload);
    await pending.promise;
  };
  const cut = f.run('cut');
  assert.equal(f.state.text, 'alpha');
  pending.resolve();
  await cut;
  assert.equal(f.state.text, 'aa');
  f.state.selections = [selection(1, 2)];
  await f.run('paste');
  assert.equal(f.state.text, 'acopieda');
  assert.equal(f.state.edits.length, 2);
  assert.equal(f.state.undoStops, 4);
  assert.equal(f.entry.metadata.readOnly, true);
});
