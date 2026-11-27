import test from 'node:test';
import assert from 'node:assert/strict';
import { DocumentSession } from '../documents/DocumentSession.js';
import { documentText } from '../documents/formatOperations.js';
import { captureOpenTabs } from '../documents/sessionRecovery.js';
import { captureHistoryTarget, applyHistory } from '../documents/historyOperations.js';
import { attachBufferFormatting } from '../editor/bufferFormatting.js';
import { normalizedModel } from '../documents/undoableModelTestSupport.js';
import { SplitEditors } from './SplitEditors.js';
import { isEditorTargetValid } from './editorTarget.js';

const file = { id: 'file', name: 'generated.proto', path: '/generated/generated.proto',
  text: 'saved alpha\n', encoding: 'gbk', bom: false, version: 'version-1' };
const disk = { ...file, text: 'new disk alpha\r\nsecond\rthird\n', encoding: 'utf-8', version: 'version-2' };

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function harness(overrides = {}, initial = file) {
  const state = { models: [], editors: [], released: [], saves: [], restore: null, releaseFailure: false };
  const platform = {
    listRecentDocuments: async () => ({ documents: [], warning: null }),
    saveDocument: async (request) => {
      state.saves.push(request);
      return { ...file, id: request.id, text: request.text, encoding: request.encoding, version: 'saved-version' };
    },
    releaseDocument: async (id) => {
      if (state.releaseFailure) throw { code: 'releaseFailure' };
      state.released.push(id);
    },
    redecodeDocument: async () => disk,
    readDiskDocument: async () => ({ ticket: 'generated-ticket', document: disk }),
    acceptDiskDocument: async () => ({ ...disk, text: '' }),
    reopenDocument: async () => disk,
    restoreOpenTabs: async () => state.restore,
    ...overrides,
  };
  let sequence = 0;
  const session = new DocumentSession({ platform, makeId: () => `generated-${++sequence}`, createBuffer: (input) => {
    if (input.name === 'bad-create.txt') throw new Error('generated model creation failed');
    const model = normalizedModel(input.text);
    const rawDispose = model.dispose;
    model.disposals = 0;
    model.isDisposed = () => model.disposals > 0;
    model.dispose = () => {
      // The production session/controller must detach both views first.
      for (const editor of state.editors) assert.notEqual(editor.getModel(), model, 'disposing an attached model');
      model.disposals += 1;
      rawDispose();
    };
    if (input.name === 'bad-edit.txt') model.pushEditOperations = () => { throw new Error('generated draft edit failed'); };
    state.models.push(model);
    return attachBufferFormatting(model, input);
  } });
  session.add(initial);
  session.add({ id: 'other', name: 'other.txt', text: 'independent text\n' });
  session.activate(initial.id);
  const split = new SplitEditors(session);
  split.connect();
  function editor(role) {
    let current = null;
    const views = new Map();
    const instance = {
      views, getModel: () => current,
      setModel(next) {
        if (current && current !== next) views.set(current, { role });
        assert.equal(next?.isDisposed() ?? false, false);
        current = next;
      },
      focus: () => split.onFocus(role),
      detachDocument(model, { forget = false } = {}) {
        if (current === model) { views.set(model, { role }); current = null; }
        if (forget) views.delete(model);
      },
    };
    state.editors.push(instance);
    split.onReady(role, instance);
    return instance;
  }
  const primary = editor('primary'), secondary = editor('secondary');
  const mountViews = () => {
    primary.setModel(session.getBuffer(session.activeId));
    secondary.setModel(session.getBuffer(split.secondaryId));
    split.flushFocus();
  };
  const share = (id = initial.id) => { session.activate(id); split.open(id); mountViews(); return session.getBuffer(id); };
  const dispose = () => { session.dispose(); split.dispose(); };
  share();
  return { session, split, state, primary, secondary, mountViews, share, dispose };
}

function assertShared(h, id) {
  const model = h.session.getBuffer(id);
  assert.ok(model);
  assert.equal(h.primary.getModel(), model);
  assert.equal(h.secondary.getModel(), model);
  assert.equal(model.disposals, 0);
  return model;
}

test('redecode and accepted external reload keep one shared model, its manual language and the new disk baseline', async (t) => {
  const h = harness(); t.after(h.dispose);
  const model = assertShared(h, file.id);
  model.preferredLanguage = 'protobuf';
  model.replaceUndoable('temporary edit\n', 'LF');
  model.undo();
  assert.equal(h.session.entries.get(file.id).metadata.dirty, false);
  await h.session.redecode(file.id, 'utf-8');
  assert.equal(assertShared(h, file.id), model);
  assert.equal(documentText(h.session.entries.get(file.id)), disk.text);
  assert.equal(model.undo(), false);
  assert.equal(model.preferredLanguage, 'protobuf');
  const next = { ...disk, text: 'later disk\n', version: 'version-3' };
  h.session.platform.readDiskDocument = async () => ({ ticket: 'later', document: next });
  h.session.platform.acceptDiskDocument = async () => ({ ...next, text: '' });
  h.session.entries.get(file.id).metadata.external = { kind: 'changed', version: next.version };
  await h.session.reloadDiskDocument(file.id);
  const entry = h.session.entries.get(file.id);
  assert.equal(assertShared(h, file.id), model);
  assert.equal(documentText(entry), next.text);
  assert.equal(entry.metadata.encoding, 'utf-8');
  assert.equal(entry.metadata.version, next.version);
  assert.equal(entry.metadata.dirty, false);
  assert.equal(entry.metadata.external, null);
  assert.equal(model.preferredLanguage, 'protobuf');
  assert.equal(h.session.getBuffer('other').getValue(), 'independent text\n');
});

test('failed decoding and disk acceptance preserve both views and the existing redo history', async (t) => {
  const h = harness({ redecodeDocument: async () => { throw { code: 'encoding' }; },
    acceptDiskDocument: async () => { throw { code: 'diskChangedAgain' }; } }); t.after(h.dispose);
  const model = assertShared(h, file.id);
  model.preferredLanguage = 'go';
  model.replaceUndoable('unsaved prior edit\n', 'LF');
  model.undo();
  await assert.rejects(h.session.redecode(file.id, 'utf-8'), (error) => error.code === 'encoding');
  await assert.rejects(h.session.reloadDiskDocument(file.id), (error) => error.code === 'diskChangedAgain');
  assert.equal(assertShared(h, file.id), model);
  assert.equal(model.redo(), true);
  assert.equal(h.primary.getModel().getValue(), 'unsaved prior edit\n');
  assert.equal(h.secondary.getModel().getValue(), 'unsaved prior edit\n');
  assert.equal(h.session.entries.get(file.id).metadata.encoding, 'gbk');
  assert.equal(h.session.entries.get(file.id).metadata.version, file.version);
  assert.equal(model.preferredLanguage, 'go');
  assert.deepEqual(h.state.released, []);
});

test('history restoration and undo preserve the shared model, current encoding, manual language and pending external warning', (t) => {
  const h = harness(); t.after(h.dispose);
  const model = assertShared(h, file.id), entry = h.session.entries.get(file.id);
  model.preferredLanguage = 'swift';
  model.replaceUndoable('local edit\n', 'LF');
  const warning = { kind: 'changed', version: 'unaccepted-disk' };
  entry.metadata.external = warning;
  const history = 'history alpha\r\nline beta\rline gamma\n';
  applyHistory(h.session, { ...captureHistoryTarget(h.session, file.id), snapshot: { text: history } });
  assert.equal(assertShared(h, file.id), model);
  assert.equal(documentText(entry), history);
  assert.equal(model.undo(), true);
  assert.equal(h.primary.getModel().getValue(), 'local edit\n');
  assert.equal(h.secondary.getModel().getValue(), 'local edit\n');
  assert.equal(entry.metadata.dirty, true);
  assert.equal(model.redo(), true);
  assert.equal(documentText(entry), history);
  assert.equal(entry.metadata.encoding, 'gbk');
  assert.equal(entry.metadata.version, file.version);
  assert.equal(entry.metadata.external, warning);
  assert.equal(model.preferredLanguage, 'swift');
  assert.deepEqual(h.state.saves, []);
});

test('failed restoration prepares no replacement views and disposes only uninstalled candidates', async (t) => {
  for (const failingName of ['bad-create.txt', 'bad-edit.txt']) {
    const h = harness({}, { ...file, path: null }); t.after(h.dispose);
    const original = assertShared(h, file.id);
    h.state.restore = { documents: [
      { ...disk, id: 'restored-file' },
      { id: 'bad-draft', name: failingName, text: 'new draft\n', savedText: '' },
    ], activeId: 'restored-file' };
    await h.session.restoreOpenTabs();
    assert.equal(assertShared(h, file.id), original);
    assert.equal(original.getValue(), file.text);
    assert.equal(h.session.activeId, file.id);
    assert.equal(h.split.secondaryId, file.id);
    assert.equal(h.session.recoveryReady, false);
    assert.match(h.session.restoreWarning, /generated .* failed/);
    assert.deepEqual(h.state.released, ['restored-file']);
    assert.equal(h.state.models.slice(2).every((model) => model.disposals === 1), true);
    assert.equal(h.session.entries.size, 2);
  }
});

test('successful startup restoration detaches the old shared model before disposal and targets the installed new model', async (t) => {
  const h = harness({}, { ...file, path: null }); t.after(h.dispose);
  const original = assertShared(h, file.id), captured = h.split.resolveTarget(file.id);
  h.state.restore = { documents: [{ ...disk, id: 'restored-file', pinned: true }], activeId: 'restored-file' };
  await h.session.restoreOpenTabs();
  assert.equal(original.disposals, 1);
  assert.equal(h.primary.getModel(), null);
  assert.equal(h.secondary.getModel(), null);
  assert.equal(h.primary.views.has(original), false);
  assert.equal(h.secondary.views.has(original), false);
  assert.equal(h.split.secondaryId, null);
  assert.equal(isEditorTargetValid(h.session, captured), false);
  const replacement = h.share('restored-file');
  assert.notEqual(replacement, original);
  assert.equal(assertShared(h, 'restored-file'), replacement);
  assert.equal(isEditorTargetValid(h.session, h.split.resolveTarget()), true);
  assert.equal(h.session.entries.get('restored-file').metadata.pinned, true);
  assert.equal(documentText(h.session.entries.get('restored-file')), disk.text);
});

test('late recovery never releases a returned file that has already been accepted into the live split views', async (t) => {
  const gate = deferred();
  const h = harness({ restoreOpenTabs: () => gate.promise }, { ...file, path: null }); t.after(h.dispose);
  const pending = h.session.restoreOpenTabs();
  h.session.add({ ...disk, id: 'already-open' });
  h.mountViews();
  const current = h.session.getBuffer('already-open');
  assert.equal(h.primary.getModel(), current);
  gate.resolve({ documents: [{ ...disk, id: 'already-open' }], activeId: 'already-open' });
  await pending;
  h.share('already-open');
  assert.equal(assertShared(h, 'already-open'), current);
  assert.deepEqual(h.state.released, []);
  assert.equal(h.session.recoveryReady, false);
});

test('accepting or reopening a failed new model preserves the shared guide and retains closed drafts for retry', async (t) => {
  const h = harness({}, { ...file, path: null, welcome: true }); t.after(h.dispose);
  const original = assertShared(h, file.id);
  await assert.rejects(h.session.acceptFiles([{ ...disk, id: 'bad-native', name: 'bad-create.txt' }]), /model creation failed/);
  assert.equal(assertShared(h, file.id), original);
  assert.deepEqual(h.state.released, ['bad-native']);
  h.session.closed.push({ id: 'bad-draft', name: 'bad-edit.txt', path: null, text: 'unrestored draft\n', savedText: '' });
  await assert.rejects(h.session.reopenClosed(), /draft edit failed/);
  assert.equal(assertShared(h, file.id), original);
  assert.equal(h.session.closed.length, 1);
  assert.equal(h.session.closed[0].text, 'unrestored draft\n');
  const closed = h.session.closed[0];
  closed.name = 'restored-draft.txt';
  assert.equal(await h.session.reopenClosed(), true);
  assert.equal(original.disposals, 1);
  assert.equal(h.primary.getModel(), null);
  assert.equal(h.secondary.getModel(), null);
  const replacement = h.share(h.session.activeId);
  assert.equal(replacement.getValue(), closed.text);
  assert.equal(h.session.closed.length, 0);
});

test('a completed save of a removed model cannot change the new shared model reusing its id', async (t) => {
  const gate = deferred();
  const h = harness({ saveDocument: () => gate.promise }, { ...file, path: null }); t.after(h.dispose);
  const original = assertShared(h, file.id);
  original.replaceUndoable('old pending save\n', 'LF');
  const saving = h.session.save(file.id);
  h.session.remove(file.id);
  h.session.add({ ...file, path: null, text: 'new unsaved draft\n', savedText: '' });
  const replacement = h.share(file.id);
  gate.resolve({ ...disk, text: 'old pending save\n' });
  assert.equal(await saving, false);
  assert.equal(assertShared(h, file.id), replacement);
  assert.equal(replacement.getValue(), 'new unsaved draft\n');
  assert.equal(h.session.entries.get(file.id).metadata.path, null);
  assert.equal(h.session.entries.get(file.id).metadata.dirty, true);
  assert.equal(original.disposals, 1);
});

test('native close failure preserves both references; success forgets them and reopening creates one new shared model', async (t) => {
  const h = harness(); t.after(h.dispose);
  const original = assertShared(h, file.id), captured = h.split.resolveTarget(file.id);
  h.state.releaseFailure = true;
  await assert.rejects(h.session.close(file.id, async () => 'discard'), (error) => error.code === 'releaseFailure');
  assert.equal(assertShared(h, file.id), original);
  assert.deepEqual(h.state.released, []);
  assert.equal(h.session.closed.length, 0);
  h.state.releaseFailure = false;
  assert.equal(await h.session.close(file.id, async () => 'discard'), true);
  assert.equal(original.disposals, 1);
  assert.equal(h.primary.getModel(), null);
  assert.equal(h.secondary.getModel(), null);
  assert.equal(h.primary.views.has(original), false);
  assert.equal(h.secondary.views.has(original), false);
  await h.session.reopenClosed();
  const replacement = h.share(file.id);
  assert.notEqual(replacement, original);
  assert.equal(assertShared(h, file.id), replacement);
  assert.equal(isEditorTargetValid(h.session, captured), false);
  assert.equal(documentText(h.session.entries.get(file.id)), disk.text);
});

test('reopening an untitled shared draft retains manual language, encoding, mixed endings and undo to its saved baseline', async (t) => {
  const baseline = 'saved one\rnext\nlast\r\n', draft = 'draft alpha\nline beta\r\nend\r';
  const initial = { id: 'draft', name: 'Untitled-7', path: null, text: draft, savedText: baseline,
    encoding: 'gbk', preferredLanguage: 'swift' };
  const h = harness({}, initial); t.after(h.dispose);
  const original = assertShared(h, initial.id);
  assert.equal(await h.session.close(initial.id, async () => 'discard'), true);
  assert.equal(original.disposals, 1);
  await h.session.reopenClosed();
  const id = h.session.activeId, replacement = h.share(id), entry = h.session.entries.get(id);
  assert.notEqual(id, initial.id);
  assert.notEqual(replacement, original);
  assert.equal(assertShared(h, id), replacement);
  assert.equal(replacement.preferredLanguage, 'swift');
  assert.equal(entry.metadata.encoding, 'gbk');
  assert.equal(documentText(entry), draft);
  assert.equal(replacement.undo(), true);
  assert.equal(documentText(entry), baseline);
  assert.equal(entry.metadata.dirty, false);
  assert.equal(replacement.redo(), true);
  assert.equal(documentText(entry), draft);
  assert.equal(entry.metadata.dirty, true);
});

test('close, batch close and quit decisions cannot approve a different model reusing the same id and revision', async (t) => {
  for (const operation of ['close', 'batch', 'quit']) {
    const h = harness({}, { ...file, path: null }); t.after(h.dispose);
    const original = assertShared(h, file.id);
    original.replaceUndoable('original dirty text\n', 'LF');
    const revision = h.session.entries.get(file.id).metadata.revision;
    let replacement;
    const decide = async () => {
      h.session.remove(file.id);
      h.session.add({ ...file, path: null, text: 'different dirty text\n', savedText: '' });
      replacement = h.share(file.id);
      assert.equal(h.session.entries.get(file.id).metadata.revision, revision);
      return 'discard';
    };
    const result = operation === 'close' ? await h.session.close(file.id, decide)
      : operation === 'batch' ? await h.session.closeTabs({ scope: 'others', anchorId: 'other' }, decide)
        : await h.session.prepareQuit(decide);
    assert.equal(result, false, operation);
    assert.equal(assertShared(h, file.id), replacement);
    assert.equal(replacement.getValue(), 'different dirty text\n');
    assert.deepEqual(h.state.released, []);
  }
});

test('a pinned shared document survives batch close and quit cancellation, and detaches only on actual session disposal', async (t) => {
  const h = harness(); t.after(h.dispose);
  const model = assertShared(h, file.id);
  model.preferredLanguage = 'go';
  h.session.togglePin(file.id);
  model.replaceUndoable('pinned unsaved text\n', 'LF');
  assert.equal(await h.session.closeTabs({ scope: 'all' }, async () => 'discard'), true);
  assert.equal(assertShared(h, file.id), model);
  assert.equal(h.session.entries.get(file.id).metadata.pinned, true);
  assert.equal(await h.session.prepareQuit(async () => 'cancel'), false);
  assert.equal(assertShared(h, file.id), model);
  assert.equal(model.preferredLanguage, 'go');
  const captures = [];
  assert.equal(await h.session.prepareQuit(async () => 'save', async () => { captures.push(captureOpenTabs(h.session)); }), true);
  assert.equal(assertShared(h, file.id), model);
  assert.equal(h.state.saves[0].text, 'pinned unsaved text\n');
  assert.equal(captures.at(-1).items[0].pinned, true);
  h.session.dispose();
  assert.equal(model.disposals, 1);
  assert.equal(h.primary.getModel(), null);
  assert.equal(h.secondary.getModel(), null);
});
