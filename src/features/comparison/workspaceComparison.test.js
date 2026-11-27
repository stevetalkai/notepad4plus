import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, node, root, deferred } from '../workspace/workspaceTestSupport.js';
import { setup } from '../documents/documentTestSupport.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { WorkspaceComparisonController } from './WorkspaceComparisonController.js';
import { comparisonSourcesAvailable, comparisonUsesDocument } from './documentComparison.js';

async function workspace() {
  const h = harness();
  const folder = root();
  h.trees.set(folder.rootId, [node('baseline'), node('other'), node('third'), node('directory', true)]);
  await h.pick(folder);
  const calls = [];
  const reply = (request) => ({ ...request,
    left: { name: 'baseline', path: '/generated/baseline', text: 'left disk\r\n🙂', encoding: 'utf-8', bom: false, version: 'left-version' },
    right: { name: request.nodeId, path: `/generated/${request.nodeId}`, text: 'right disk\n', encoding: 'utf-8', bom: false, version: 'right-version' } });
  h.platform.previewWorkspaceComparison = async (request) => { calls.push(request); return reply(request); };
  const controller = new WorkspaceComparisonController({ workspace: h.store });
  return { ...h, folder, controller, calls, reply };
}

test('baseline and another file compare left/right disk texts without requiring an open document', async () => {
  const h = await workspace();
  const baseline = h.controller.mark('baseline');
  assert.equal(h.controller.getSnapshot().status.name, 'baseline');
  assert.equal(baseline.nodeId, 'baseline');
  const result = await h.controller.capture('other');
  assert.deepEqual(h.calls, [{ workspaceId: h.folder.id, baselineNodeId: 'baseline', nodeId: 'other' }]);
  assert.equal(result.originalText, 'left disk\r\n🙂');
  assert.equal(result.modifiedText, 'right disk\n');
  assert.equal(result.originalName, 'baseline');
  assert.equal(result.modifiedName, 'other');
  assert.equal(comparisonSourcesAvailable(null, result), true);
  assert.equal(h.controller.getSnapshot().baseline, null);
  assert.equal(h.controller.getSnapshot().comparing, false);
  assert.deepEqual(h.controller.getSnapshot().status, { kind: 'marked', name: 'baseline' });
  assert.equal(Object.isFrozen(result), true);
});

test('open dirty files, edits, saves, and closing all tabs do not supply or own workspace comparison text', async () => {
  const h = await workspace(), waiting = deferred();
  const d = setup();
  const other = d.session.add({ id: 'other-doc', name: 'other', path: '/generated/other', text: 'saved other' });
  d.session.entries.get(d.id).metadata.path = '/generated/baseline';
  d.buffer.setValue('unsaved left'); d.session.getBuffer(other).setValue('unsaved right');
  const before = [d.session.entries.get(d.id), d.session.entries.get(other)];
  const baselineModel = d.buffer, otherModel = d.session.getBuffer(other);
  const baselineVersion = baselineModel.getAlternativeVersionId(), otherVersion = otherModel.getAlternativeVersionId();
  h.controller.mark('baseline');
  h.platform.previewWorkspaceComparison = (request) => waiting.promise.then(() => h.reply(request));
  const read = h.controller.capture('other');
  d.session.activate(other);
  d.session.entries.get(d.id).metadata.saving = true;
  d.session.entries.get(d.id).metadata.path = '/generated/renamed';
  const records = d.session.getSnapshot().documents;
  waiting.resolve(); const result = await read;
  assert.equal(result.originalText, 'left disk\r\n🙂');
  assert.equal(result.modifiedText, 'right disk\n');
  assert.equal(d.session.getBuffer(d.id), baselineModel);
  assert.equal(d.session.getBuffer(other), otherModel);
  assert.equal(baselineModel.getAlternativeVersionId(), baselineVersion);
  assert.equal(otherModel.getAlternativeVersionId(), otherVersion);
  assert.deepEqual([baselineModel.getValue(), otherModel.getValue()], ['unsaved left', 'unsaved right']);
  assert.deepEqual([d.session.entries.get(d.id), d.session.entries.get(other)], before);
  assert.deepEqual(d.session.getSnapshot().documents, records);
  assert.equal(comparisonUsesDocument(result, d.id), false);
  assert.equal(comparisonUsesDocument(result, other), false);
  d.session.entries.get(d.id).metadata.saving = false;
  assert.equal(await d.session.closeTabs({ scope: 'all' }, async () => 'discard'), true);
  assert.deepEqual(d.released, [d.id, other]);
  assert.equal(d.session.entries.has(d.id), false);
  assert.equal(d.session.entries.has(other), false);
  assert.equal(comparisonSourcesAvailable(d.session, result), true);
  assert.equal(result.modifiedText, 'right disk\n');
});

test('comparison failure retains the baseline and permits a successful retry', async () => {
  const h = await workspace();
  const baseline = h.controller.mark('baseline');
  const error = { code: 'workspaceRead', detail: 'generated read failure' };
  h.platform.previewWorkspaceComparison = async () => { throw error; };
  await assert.rejects(h.controller.capture('other'), (actual) => actual === error);
  assert.equal(h.controller.getSnapshot().baseline, baseline);
  assert.equal(h.controller.getSnapshot().comparing, false);
  h.platform.previewWorkspaceComparison = async (request) => h.reply(request);
  assert.equal((await h.controller.capture('other')).modifiedName, 'other');
  assert.equal(h.controller.getSnapshot().baseline, null);
});

test('same file, directories, missing nodes, and missing platform support refuse before native reads', async () => {
  const h = await workspace();
  assert.throws(() => h.controller.mark('directory'), { code: 'workspaceNodeUnavailable' });
  assert.throws(() => h.controller.mark('missing'), { code: 'workspaceNodeUnavailable' });
  await assert.rejects(h.controller.capture('other'), { code: 'workspaceNodeUnavailable' });
  h.controller.mark('baseline');
  for (const id of ['baseline', 'directory', 'missing']) {
    await assert.rejects(h.controller.capture(id), { code: 'workspaceNodeUnavailable' });
  }
  delete h.platform.previewWorkspaceComparison;
  await assert.rejects(h.controller.capture('other'), { code: 'desktopRequired' });
  assert.equal(h.calls.length, 0);
  assert.equal(h.controller.getSnapshot().baseline.nodeId, 'baseline');
});

for (const action of ['remark', 'clear', 'cancel', 'close comparison', 'replace root', 'round trip root', 'close root', 'dispose']) {
  test(`late comparison success and error are ignored after ${action}`, async (t) => {
    for (const fails of [false, true]) await t.test(fails ? 'late error' : 'late success', async () => {
      const h = await workspace(), waiting = deferred();
      h.platform.previewWorkspaceComparison = (request) => waiting.promise.then(() => h.reply(request));
      h.controller.mark('baseline');
      let current = true;
      const read = h.controller.capture('other', { isCurrent: () => current });
      if (action === 'remark') h.controller.mark('baseline');
      if (action === 'clear') h.controller.clear();
      if (action === 'cancel') h.controller.cancel();
      if (action === 'close comparison') current = false;
      if (action === 'replace root' || action === 'round trip root') {
        await h.pick(root('replacement'));
        if (action === 'round trip root') await h.pick(h.folder);
      }
      if (action === 'close root') await h.store.close();
      if (action === 'dispose') h.controller.dispose();
      const expected = h.controller.getSnapshot().baseline;
      if (fails) waiting.reject({ code: 'workspaceRead' }); else waiting.resolve();
      assert.equal(await read, null);
      assert.equal(h.controller.getSnapshot().baseline, expected);
      assert.equal(h.controller.getSnapshot().comparing, false);
    });
  });
}

test('a second compare wins even when the older read finishes or fails later', async (t) => {
  for (const fails of [false, true]) await t.test(fails ? 'older error' : 'older success', async () => {
    const h = await workspace(), first = deferred(), second = deferred();
    h.platform.previewWorkspaceComparison = (request) => (request.nodeId === 'other' ? first : second).promise.then(() => h.reply(request));
    h.controller.mark('baseline');
    const old = h.controller.capture('other'), current = h.controller.capture('third');
    second.resolve(); const snapshot = await current;
    assert.equal(snapshot.modifiedName, 'third');
    if (fails) first.reject({ code: 'workspaceRead' }); else first.resolve();
    assert.equal(await old, null);
    assert.equal(h.controller.getSnapshot().baseline, null);
  });
});

test('refreshing identical node identities preserves a baseline and an outstanding comparison', async () => {
  const h = await workspace(), waiting = deferred();
  h.controller.mark('baseline'); const baseline = h.controller.getSnapshot().baseline;
  h.platform.previewWorkspaceComparison = (request) => waiting.promise.then(() => h.reply(request));
  const read = h.controller.capture('other');
  await h.store.refresh();
  assert.equal(h.controller.getSnapshot().baseline, baseline);
  waiting.resolve(); assert.equal((await read).modifiedText, 'right disk\n');
});

test('replacement nodes at the same display path do not inherit the baseline identity', async () => {
  const h = await workspace(), waiting = deferred();
  h.controller.mark('baseline');
  h.platform.previewWorkspaceComparison = (request) => waiting.promise.then(() => h.reply(request));
  const read = h.controller.capture('other');
  h.trees.set(h.folder.rootId, [{ ...node('baseline'), id: 'new-baseline' }, node('other')]);
  await h.store.refresh();
  assert.equal(h.controller.getSnapshot().baseline, null);
  waiting.resolve(); assert.equal(await read, null);
  h.controller.mark('new-baseline');
  assert.equal(h.controller.getSnapshot().baseline.nodeId, 'new-baseline');
});

test('a removed or renamed target cancels its pending read without clearing a valid baseline', async (t) => {
  for (const rename of [false, true]) await t.test(rename ? 'rename target' : 'remove target', async () => {
    const h = await workspace(), waiting = deferred();
    h.controller.mark('baseline'); const baseline = h.controller.getSnapshot().baseline;
    h.platform.previewWorkspaceComparison = (request) => waiting.promise.then(() => h.reply(request));
    const read = h.controller.capture('other');
    h.trees.set(h.folder.rootId, [node('baseline'), ...(rename ? [{ ...node('other'), name: 'renamed' }] : [])]);
    await h.store.refresh(); waiting.resolve();
    assert.equal(await read, null);
    assert.equal(h.controller.getSnapshot().baseline, baseline);
  });
});

test('native ID mismatches and malformed text fail without clearing the baseline', async (t) => {
  for (const field of ['workspaceId', 'baselineNodeId', 'nodeId', 'left text']) await t.test(field, async () => {
    const h = await workspace(); h.controller.mark('baseline');
    h.platform.previewWorkspaceComparison = async (request) => {
      const result = h.reply(request);
      if (field === 'left text') result.left.text = null; else result[field] = 'wrong-id';
      return result;
    };
    await assert.rejects(h.controller.capture('other'), { code: field === 'left text' ? 'comparisonUnavailable' : 'workspaceChanged' });
    assert.equal(h.controller.getSnapshot().baseline.nodeId, 'baseline');
    assert.equal(h.controller.getSnapshot().comparing, false);
  });
});

test('completed text survives native reply mutation, source closing, and workspace replacement', async () => {
  const h = await workspace(); let reply;
  h.platform.previewWorkspaceComparison = async (request) => { reply = h.reply(request); return reply; };
  h.controller.mark('baseline'); const snapshot = await h.controller.capture('other');
  reply.left.text = 'later native mutation'; reply.right.name = 'later name';
  await h.pick(root('another')); await h.store.close();
  assert.equal(snapshot.originalText, 'left disk\r\n🙂');
  assert.equal(snapshot.modifiedName, 'other');
  assert.equal(comparisonSourcesAvailable(null, snapshot), true);
});

test('successful comparison retains the marked status until explicit clear or the root closes', async () => {
  const h = await workspace();
  h.controller.mark('baseline'); const status = h.controller.getSnapshot().status;
  const snapshot = await h.controller.capture('other');
  assert.equal(h.controller.getSnapshot().baseline, null);
  assert.equal(h.controller.getSnapshot().status, status);
  await h.store.refresh();
  assert.equal(h.controller.getSnapshot().status, status);
  h.controller.clear();
  assert.equal(h.controller.getSnapshot().status, null);
  h.controller.mark('baseline'); await h.controller.capture('other');
  await h.store.close();
  assert.equal(h.controller.getSnapshot().status, null);
  assert.equal(comparisonSourcesAvailable(null, snapshot), true);
  await h.pick(h.folder); h.controller.mark('baseline'); await h.controller.capture('other');
  await h.pick(root('replacement'));
  assert.equal(h.controller.getSnapshot().status, null);
});

test('effect replay preserves the baseline; actual release unsubscribes and rejects pending disk results', async () => {
  const h = await workspace(), holder = { current: null }, waiting = deferred();
  h.controller.dispose();
  const create = () => new WorkspaceComparisonController({ workspace: h.store });
  const lease = getStableResource(holder, [h.store], create);
  const controller = lease.resource;
  controller.mark('baseline'); const baseline = controller.getSnapshot().baseline;
  const firstRelease = lease.retain(); firstRelease();
  const replay = getStableResource(holder, [h.store], () => assert.fail('must preserve controller'));
  const release = replay.retain(); await Promise.resolve();
  assert.equal(replay.resource.getSnapshot().baseline, baseline);
  h.platform.previewWorkspaceComparison = (request) => waiting.promise.then(() => h.reply(request));
  const pending = controller.capture('other');
  const listenerCount = h.store.listeners.size;
  release(); await Promise.resolve();
  assert.equal(h.store.listeners.size, listenerCount - 1);
  waiting.resolve(); assert.equal(await pending, null);
  assert.throws(() => controller.mark('baseline'), { code: 'workspaceUnavailable' });
});
