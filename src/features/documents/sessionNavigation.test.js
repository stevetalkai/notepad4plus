import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './documentTestSupport.js';
import { DocumentSession } from './DocumentSession.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { captureOpenTabs } from './sessionRecovery.js';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function threeTabs(overrides) {
  const f = setup(overrides), a = f.id, b = f.session.newDocument(), c = f.session.newDocument();
  return { ...f, a, b, c };
}

test('ordinary activation, repeat selection and navigation produce a route without changing model text', () => {
  const f = threeTabs(), { session, a, b, c } = f;
  const model = session.getBuffer(b); model.setValue('未保存编辑');
  assert.equal(session.navigateBack(), true);
  assert.equal(session.activeId, b);
  assert.equal(session.getSnapshot().canNavigateBack, true);
  assert.equal(session.getSnapshot().canNavigateForward, true);
  session.activate(b); session.togglePin(b); session.moveDocument(b, 0); session.publish();
  assert.deepEqual(session.navigationHistory.entries, [a, b, c]);
  assert.equal(session.navigateForward(), true);
  assert.equal(session.activeId, c);
  assert.equal(session.navigateBack(), true);
  const d = session.newDocument();
  assert.deepEqual(session.navigationHistory.entries, [a, b, d]);
  assert.equal(session.navigateForward(), false);
  assert.equal(session.getBuffer(b), model);
  assert.equal(model.getValue(), '未保存编辑');
});

test('session visits are capped at fifty even when only three documents remain open', () => {
  const { session, a, b, c } = threeTabs();
  for (let index = 0; index < 70; index++) session.activate(index % 2 ? a : b);
  assert.equal(session.entries.size, 3);
  assert.equal(session.navigationHistory.entries.length, 50);
  assert.equal(session.navigationHistory.entries.includes(c), false);
  for (let count = 0; count < 49; count++) assert.equal(session.navigateBack(), true);
  assert.equal(session.navigateBack(), false);
  assert.equal(session.getSnapshot().canNavigateBack, false);
});

test('busy and restoring reject navigation before moving the cursor; normal saves and disk reads do not block switching', () => {
  const { session, a, b, c } = threeTabs(), before = [...session.navigationHistory.entries];
  assert.equal(session.navigateBack({ busy: true }), false);
  assert.equal(session.activeId, c);
  assert.equal(session.navigationHistory.currentId, c);
  session.restoring = true;
  assert.equal(session.navigateBack(), false);
  assert.equal(session.navigationHistory.currentId, c);
  session.restoring = false;
  session.saves.set(c, Promise.resolve()); session.diskReads.add(c);
  assert.equal(session.navigateBack(), true);
  assert.equal(session.activeId, b);
  assert.equal(session.navigateForward({ busy: true }), false);
  assert.equal(session.navigationHistory.currentId, b);
  assert.deepEqual(session.navigationHistory.entries, before);
  assert.equal(session.navigateBack(), true);
  assert.equal(session.activeId, a);
});

test('a real pending save keeps its original document while navigation switches to another model', async () => {
  const waiting = deferred(), requests = [], f = threeTabs({ saveDocument: (request) => { requests.push(request); return waiting.promise; } });
  const { session, b, c } = f, model = session.getBuffer(c);
  model.setValue('等待保存的正文');
  const saving = session.save(c);
  assert.equal(session.navigateBack(), true);
  assert.equal(session.activeId, b);
  waiting.resolve({ id: c, path: '/saved-c.txt', name: 'saved-c.txt', encoding: 'utf-8', version: 'saved' });
  assert.equal(await saving, true);
  assert.equal(requests[0].id, c);
  assert.equal(requests[0].text, '等待保存的正文');
  assert.equal(session.getBuffer(c), model);
  assert.equal(session.entries.get(c).metadata.dirty, false);
  assert.equal(session.activeId, b);
  assert.equal(session.navigateForward(), true);
  assert.equal(session.activeId, c);
});

test('cancelled, pinned and failed close preserve the route and forward branch', async () => {
  for (const reason of ['cancel', 'pin', 'flush', 'save']) {
    const f = threeTabs({ saveDocument: async () => { throw new Error('disk full'); } });
    const { session, b } = f; session.navigateBack();
    session.getBuffer(b).setValue('保留编辑');
    const before = [...session.navigationHistory.entries], cursor = session.navigationHistory.cursor;
    if (reason === 'cancel') assert.equal(await session.close(b, async () => 'cancel'), false);
    else if (reason === 'pin') {
      session.togglePin(b);
      await assert.rejects(session.close(b, async () => 'discard'), (error) => error.code === 'pinnedTab');
    } else if (reason === 'save') await assert.rejects(session.close(b, async () => 'save'), /disk full/);
    else await assert.rejects(session.close(b, async () => 'discard', async () => { throw new Error('annotations not accepted'); }), /annotations/);
    assert.equal(session.entries.has(b), true);
    assert.deepEqual(session.navigationHistory.entries, before);
    assert.equal(session.navigationHistory.cursor, cursor);
    assert.equal(session.getSnapshot().canNavigateForward, true);
    assert.deepEqual(f.released, []);
  }
});

test('successful close removes all visits to a closed file and records its actual surviving neighbor', async () => {
  const { session, a, b, c } = threeTabs();
  session.activate(a); session.activate(b); session.activate(a);
  assert.equal(await session.close(b, async () => 'discard'), true);
  assert.equal(session.navigationHistory.entries.includes(b), false);
  assert.equal(session.activeId, a);
  assert.equal(session.navigateBack(), true);
  assert.equal(session.activeId, c);
  assert.equal(await session.close(c, async () => 'discard'), true);
  assert.equal(session.activeId, a);
  assert.deepEqual(session.navigationHistory.entries, [a]);
  assert.equal(session.getSnapshot().canNavigateBack, false);
  assert.equal(session.getSnapshot().canNavigateForward, false);
});

test('batch cancellation keeps the route; successful batch removal never leaves closed targets', async () => {
  const { session, a, b, c } = threeTabs();
  session.getBuffer(b).setValue('不保存先取消');
  session.togglePin(a);
  const before = [...session.navigationHistory.entries];
  assert.equal(await session.closeTabs({ scope: 'all' }, async () => 'cancel'), false);
  assert.deepEqual(session.navigationHistory.entries, before);
  assert.equal(await session.closeTabs({ scope: 'all' }, async () => 'discard'), true);
  assert.deepEqual([...session.entries.keys()], [a]);
  assert.deepEqual(session.navigationHistory.entries, [a]);
  assert.equal(session.navigationHistory.entries.includes(b), false);
  assert.equal(session.navigationHistory.entries.includes(c), false);
  assert.equal(session.navigateBack(), false);
});

test('closing the final draft and reopening it records a new document ID rather than reviving its old route', async () => {
  const { session, id } = setup(); session.getBuffer(id).setValue('草稿正文');
  assert.equal(await session.close(id, async () => 'discard'), true);
  const welcome = session.activeId;
  assert.deepEqual(session.navigationHistory.entries, [welcome]);
  assert.equal(await session.reopenClosed(), true);
  const reopened = session.activeId;
  assert.notEqual(reopened, id);
  assert.equal(session.getBuffer(reopened).getValue(), '草稿正文');
  assert.equal(session.navigationHistory.entries.includes(id), false);
  assert.equal(session.navigationHistory.currentId, reopened);
});

test('normal acceptance visits installed files, but startup restoration records only its final active document', async () => {
  const files = ['one', 'two', 'three'].map((id) => ({ id, name: `${id}.txt`, path: `/${id}.txt`, text: id }));
  const accepted = setup();
  await accepted.session.acceptFiles(files);
  assert.deepEqual(accepted.session.navigationHistory.entries, [accepted.id, 'one', 'two', 'three']);
  const restoring = setup({ restoreOpenTabs: async () => ({ documents: files, activeId: 'two', warning: null }) });
  await restoring.session.restoreOpenTabs();
  assert.deepEqual(restoring.session.navigationHistory.entries, ['two']);
  assert.equal(restoring.session.getSnapshot().canNavigateBack, false);
  assert.equal(restoring.session.getSnapshot().canNavigateForward, false);
  restoring.session.activate('one');
  assert.equal(restoring.session.navigateBack(), true);
  assert.equal(restoring.session.activeId, 'two');
  assert.equal('navigationHistory' in captureOpenTabs(restoring.session), false);
});

test('a cancelled late restore retains user tabs and does not append unseen restored files', async () => {
  const waiting = deferred(), { session, id, released } = setup({ restoreOpenTabs: () => waiting.promise });
  const restore = session.restoreOpenTabs();
  const user = session.newDocument(); session.getBuffer(user).setValue('等待时的新草稿');
  waiting.resolve({ documents: [{ id: 'late-disk', path: '/late.txt', name: 'late.txt', text: 'old' }], activeId: 'late-disk' });
  await restore;
  assert.equal(session.activeId, user);
  assert.deepEqual(session.navigationHistory.entries, [id, user]);
  assert.equal(session.navigationHistory.entries.includes('late-disk'), false);
  assert.deepEqual(released, ['late-disk']);
});

test('secondary focus is not a primary visit; swapping changes the primary route without changing either model', () => {
  const { session, a, b, c } = threeTabs();
  const split = new SplitEditors(session); split.connect();
  const primaryModel = session.getBuffer(c), secondaryModel = session.getBuffer(a);
  split.open(a);
  split.primaryEditor.current = { getModel: () => session.getBuffer(session.activeId) };
  split.secondaryEditor.current = { getModel: () => secondaryModel };
  split.onFocus('secondary');
  assert.deepEqual(session.navigationHistory.entries, [a, b, c]);
  assert.equal(split.swap(), true);
  assert.deepEqual(session.navigationHistory.entries, [a, b, c, a]);
  assert.equal(split.secondaryId, c);
  assert.equal(session.navigateBack(), true);
  assert.equal(session.activeId, c);
  assert.equal(session.getBuffer(c), primaryModel);
  assert.equal(session.getBuffer(a), secondaryModel);
  split.disconnect();
});

test('effect replay retains history while actual session disposal clears it and forbids navigation', async () => {
  const f = setup(), holder = { current: null };
  const lease = getStableResource(holder, [], () => new DocumentSession({ createBuffer: f.session.createBuffer, platform: f.platform }));
  let release = lease.retain();
  const session = lease.resource;
  session.add({ id: 'A', name: 'A', text: '' }); session.add({ id: 'B', name: 'B', text: '' });
  release(); release = lease.retain(); await Promise.resolve();
  assert.equal(session.navigateBack(), true);
  assert.equal(session.activeId, 'A');
  assert.equal(session.getSnapshot().canNavigateForward, true);
  release(); await Promise.resolve();
  assert.equal(session.disposed, true);
  assert.deepEqual(session.navigationHistory.entries, []);
  assert.equal(session.getSnapshot().canNavigateBack, false);
  assert.equal(session.getSnapshot().canNavigateForward, false);
  assert.equal(session.navigateBack(), false);
  assert.equal(session.navigateForward(), false);
});
