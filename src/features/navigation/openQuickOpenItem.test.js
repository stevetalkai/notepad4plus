import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TABS } from '../documents/DocumentSession.js';
import { documentText } from '../documents/formatOperations.js';
import { QuickOpenStore } from './QuickOpenStore.js';
import { source, recent, recentItem, fixture, deferred } from './quickOpenTestSupport.js';

test('open dirty and clean tabs only activate their original model, saved baseline and undo history', async () => {
  for (const dirty of [false, true]) {
    const f = fixture(); f.session.add(source);
    const entry = f.session.entries.get(source.id), model = entry.buffer;
    if (dirty) model.replaceUndoable('未保存正文', 'LF');
    const before = { ...entry.metadata }, savedVersion = entry.savedVersion;
    f.session.activate(f.id);
    assert.deepEqual(await f.open({ type: 'open', id: source.id }), { opened: true, id: source.id, errors: [] });
    assert.equal(f.session.getBuffer(source.id), model);
    assert.deepEqual(entry.metadata, before);
    assert.equal(entry.savedVersion, savedVersion);
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.released, []);
    if (dirty) { assert.equal(model.undo(), true); assert.equal(documentText(entry), source.text); }
  }
});

test('drafts and the already active tag still request primary focus without native reads', async () => {
  const f = fixture(); f.buffer.setValue('草稿');
  const item = { type: 'open', id: f.id };
  assert.equal((await f.open(item)).id, f.id);
  assert.deepEqual(f.opened, [f.id]);
  assert.equal(f.session.getBuffer(f.id), f.buffer);
  assert.equal(f.buffer.getValue(), '草稿');
  assert.deepEqual(f.calls, []);
});

test('disposed, restoring, missing tabs and stale recent records reject before native access', async () => {
  for (const kind of ['disposed', 'restoring', 'missing-tab', 'missing-recent', 'changed-recent']) {
    const f = fixture(); let item = recentItem;
    if (kind === 'disposed') f.session.dispose();
    else if (kind === 'restoring') f.session.restoring = true;
    else if (kind === 'missing-tab') item = { type: 'open', id: 'absent' };
    else if (kind === 'missing-recent') f.session.recent = [];
    else f.session.recent[0].path = '/generated/changed.txt';
    await assert.rejects(f.open(item), (error) => error.code === (kind === 'restoring' ? 'documentBusy'
      : kind === 'missing-recent' ? 'missingDocument' : 'documentChanged'));
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.opened, []);
  }
});

test('a recent candidate already opened since list creation activates without native reads or reload', async () => {
  for (const dirty of [false, true]) {
    const f = fixture(); f.session.add(source);
    const entry = f.session.entries.get(source.id), buffer = entry.buffer;
    if (dirty) buffer.replaceUndoable('新编辑', 'LF');
    f.session.activate(f.id);
    assert.equal((await f.open()).id, source.id);
    assert.equal(f.session.getBuffer(source.id), buffer);
    assert.equal(documentText(entry), dirty ? '新编辑' : source.text);
    assert.deepEqual(f.calls, []);
  }
});

test('new recent documents use only opaque recent IDs and normal mixed-ending and encoding acceptance', async () => {
  const f = fixture();
  assert.deepEqual(await f.open(), { opened: true, id: source.id, errors: [] });
  const entry = f.session.entries.get(source.id);
  assert.equal(documentText(entry), source.text);
  assert.equal(entry.metadata.encoding, source.encoding);
  assert.equal(entry.metadata.version, source.version);
  assert.equal(entry.metadata.dirty, false);
  assert.deepEqual(f.calls, [recent.id]);
  assert.deepEqual(f.opened, [source.id]);
});

test('late recent replies cannot replace text or undo in a same-ID model opened by another operation', async () => {
  const waiting = deferred(), f = fixture({ openRecentDocument: () => waiting.promise });
  const opening = f.open(); f.session.add(source);
  const entry = f.session.entries.get(source.id), model = entry.buffer;
  model.replaceUndoable('另一操作的新正文', 'LF'); f.session.activate(f.id);
  waiting.resolve(source);
  assert.equal((await opening).id, source.id);
  assert.equal(f.session.getBuffer(source.id), model);
  assert.equal(documentText(entry), '另一操作的新正文');
  assert.deepEqual(f.released, []);
  assert.equal(model.undo(), true);
  assert.equal(documentText(entry), source.text);
});

test('same-path models with a different reply ID retain their body and release only the extra unclaimed ID', async () => {
  const waiting = deferred(), f = fixture({ openRecentDocument: () => waiting.promise });
  const opening = f.open(); f.session.add({ ...source, id: 'other-native' });
  const entry = f.session.entries.get('other-native'); entry.buffer.replaceUndoable('保留', 'LF');
  waiting.resolve(source);
  assert.equal((await opening).id, 'other-native');
  assert.equal(documentText(entry), '保留');
  assert.deepEqual(f.released, [source.id]);
});

test('cancelled and disposed pending reads release unclaimed handles without installing or activating', async () => {
  for (const action of ['cancel', 'dispose']) {
    const waiting = deferred(), f = fixture({ openRecentDocument: () => waiting.promise });
    const opening = f.open();
    if (action === 'cancel') f.cancel(); else f.session.dispose();
    waiting.resolve(source);
    assert.equal(await opening, null);
    assert.equal(f.session.entries.has(source.id), false);
    assert.deepEqual(f.released, [source.id]);
    assert.deepEqual(f.opened, []);
  }
});

test('cancellation cannot release a native reply already claimed by another opening', async () => {
  const waiting = deferred(), f = fixture({ openRecentDocument: () => waiting.promise });
  const opening = f.open(); f.session.add(source); f.cancel(); waiting.resolve(source);
  assert.equal(await opening, null);
  assert.equal(f.session.entries.has(source.id), true);
  assert.deepEqual(f.released, []);
});

test('invalid native paths release only unclaimed IDs and never overwrite a saved-as owned model', async () => {
  const changed = { ...source, path: '/generated/unexpected.txt' };
  const f = fixture({ openRecentDocument: async () => changed });
  await assert.rejects(f.open(), (error) => error.code === 'documentChanged');
  assert.deepEqual(f.released, [source.id]);
  const waiting = deferred(), owned = fixture({ openRecentDocument: () => waiting.promise });
  const opening = owned.open(); owned.session.add(changed); owned.session.activate(owned.id); waiting.resolve(source);
  await assert.rejects(opening, (error) => error.code === 'documentChanged');
  assert.equal(owned.session.activeId, owned.id);
  assert.equal(owned.session.entries.get(source.id).metadata.path, changed.path);
  assert.deepEqual(owned.released, []);
});

test('natural edits, saves, navigation, replacement and close while recent bookkeeping waits quietly suppress stale focus', async () => {
  for (const race of ['active', 'edit', 'version', 'path', 'model', 'closed', 'restore']) {
    const waiting = deferred(), f = fixture({ listRecentDocuments: () => waiting.promise });
    const opening = f.open(); await Promise.resolve();
    const entry = f.session.entries.get(source.id); assert.ok(entry);
    if (race === 'active') f.session.activate(f.id);
    else if (race === 'edit') entry.buffer.replaceUndoable('等待期间的新编辑', 'LF');
    else if (race === 'version') entry.metadata.version = 'newly-saved';
    else if (race === 'path') entry.metadata.path = '/generated/saved-as.txt';
    else if (race === 'model') entry.buffer = f.buffer;
    else if (race === 'closed') f.session.remove(source.id);
    else f.session.restoring = true;
    waiting.resolve({ documents: [recent] });
    assert.equal(await opening, null);
    assert.deepEqual(f.opened, []);
    assert.deepEqual(f.released, []);
    if (race === 'active') assert.equal(f.session.activeId, f.id);
    if (race === 'edit') assert.equal(documentText(entry), '等待期间的新编辑');
  }
});

test('explicit cancel after model installation preserves the accepted session-owned model', async () => {
  const waiting = deferred(), f = fixture({ listRecentDocuments: () => waiting.promise });
  const opening = f.open(); await Promise.resolve();
  const entry = f.session.entries.get(source.id); f.cancel(); waiting.resolve({ documents: [recent] });
  assert.equal(await opening, null);
  assert.equal(f.session.entries.get(source.id), entry);
  assert.deepEqual(f.released, []);
  assert.deepEqual(f.opened, []);
});

test('normal dialog/store disposal does not cancel the selected background opening', async () => {
  const waiting = deferred(), f = fixture({ openRecentDocument: () => waiting.promise });
  const store = new QuickOpenStore(f.session), opening = f.open(); store.dispose();
  waiting.resolve(source);
  assert.equal((await opening).opened, true);
  assert.deepEqual(f.opened, [source.id]);
});

test('capacity and model-creation failures keep normal session cleanup ownership', async () => {
  const f = fixture();
  for (let count = 1; count < MAX_TABS; count++) f.session.newDocument();
  for (const { metadata } of f.session.entries.values()) metadata.pinned = true;
  const activeId = f.session.activeId;
  assert.deepEqual(await f.open(), { opened: false, errors: [{ code: 'tabLimit', detail: source.name }] });
  assert.deepEqual(f.released, [source.id]);
  assert.equal(f.session.activeId, activeId);
  const broken = fixture(); broken.session.createBuffer = () => { throw new Error('generated model failure'); };
  await assert.rejects(broken.open(), /generated model failure/);
  assert.deepEqual(broken.released, [source.id]);
});

test('actual native errors are reported and superseded native errors are quiet', async () => {
  const error = { code: 'permission', detail: 'generated sample' };
  const f = fixture({ openRecentDocument: async () => { throw error; } });
  await assert.rejects(f.open(), (failure) => failure === error);
  const waiting = deferred(), cancelled = fixture({ openRecentDocument: () => waiting.promise });
  const opening = cancelled.open(); cancelled.cancel(); waiting.reject(error);
  assert.equal(await opening, null);
  assert.deepEqual(cancelled.released, []);
});

test('cleanup failures remain visible without replacing the invalid-reply cause', async () => {
  const cleanupError = { code: 'permission' };
  const f = fixture({ openRecentDocument: async () => ({ ...source, path: '/wrong.txt' }),
    releaseDocument: async () => { throw cleanupError; } });
  await assert.rejects(f.open(), (error) => error.code === 'documentChanged' && error.cleanupError === cleanupError);
  const waiting = deferred(), cancelled = fixture({ openRecentDocument: () => waiting.promise,
    releaseDocument: async () => { throw cleanupError; } });
  const opening = cancelled.open(); cancelled.cancel(); waiting.resolve(source);
  await assert.rejects(opening, (error) => error === cleanupError);
});

test('changes during extra-handle cleanup preserve the existing model and do not claim stale focus', async () => {
  const read = deferred(), cleanup = deferred(), f = fixture({ openRecentDocument: () => read.promise,
    releaseDocument: () => cleanup.promise });
  const opening = f.open(); f.session.add({ ...source, id: 'other-id' });
  const entry = f.session.entries.get('other-id'); read.resolve(source); await Promise.resolve();
  entry.buffer.replaceUndoable('清理等待期间编辑', 'LF'); cleanup.resolve();
  assert.equal(await opening, null);
  assert.equal(documentText(entry), '清理等待期间编辑');
  assert.deepEqual(f.opened, []);
});

test('a synchronous activation listener redirect does not request focus on the stale target', async () => {
  const f = fixture(); f.session.add(source); f.session.activate(f.id);
  const stop = f.session.subscribe(() => { if (f.session.activeId === source.id) f.session.activate(f.id); });
  assert.equal(await f.open({ type: 'open', id: source.id }), null);
  assert.equal(f.session.activeId, f.id);
  assert.deepEqual(f.opened, []); stop();
});

test('a synchronous acceptance listener redirect is not captured as successful target activation', async () => {
  const f = fixture();
  const stop = f.session.subscribe(() => { if (f.session.activeId === source.id) f.session.activate(f.id); });
  assert.equal(await f.open(), null);
  assert.equal(f.session.activeId, f.id);
  assert.ok(f.session.entries.has(source.id));
  assert.deepEqual(f.opened, []); stop();
});

test('restoration starting during a read rejects and releases the unaccepted reply', async () => {
  const waiting = deferred(), f = fixture({ openRecentDocument: () => waiting.promise });
  const opening = f.open(); f.session.restoring = true; waiting.resolve(source);
  await assert.rejects(opening, (error) => error.code === 'documentBusy');
  assert.deepEqual(f.released, [source.id]);
  assert.deepEqual(f.opened, []);
});

test('quick open at fifty tabs installs and focuses the incoming file after automatic closure', async () => {
  const f = fixture();
  for (let count = 1; count < MAX_TABS; count++) f.session.newDocument();
  const oldest = [...f.session.entries.keys()][0];
  assert.deepEqual(await f.open(), { opened: true, id: source.id, errors: [] });
  assert.equal(f.session.entries.size, MAX_TABS);
  assert.equal(f.session.entries.has(oldest), false);
  assert.equal(f.session.activeId, source.id);
  assert.deepEqual(f.opened, [source.id]);
  assert.equal(documentText(f.session.entries.get(source.id)), source.text);
  f.session.dispose();
});
