import test from 'node:test';
import assert from 'node:assert/strict';
import { searchControllerFixture, flushSearchMicrotasks } from './searchControllerTestSupport.js';

function fixture(t, text = 'a a a') {
  const notifications = [];
  const h = searchControllerFixture({ documents: [{ id: 'source', name: 'source.txt', text }],
    onReplacementCompleted: result => notifications.push(result) });
  t.after(h.dispose); return { ...h, notifications };
}

test('replace one and complete replace all each notify once with actual count and captured document ID', async t => {
  const h = fixture(t); h.open(); h.controller.replaceCurrent();
  assert.deepEqual(h.notifications, [{ action: 'replaceOne', replacedCount: 1, documentId: 'source' }]);
  assert.equal(h.controller.getSnapshot().notice.localizationKey, 'app.replacement_complete_placeholder_replaced');
  h.open(); const pending = h.controller.replaceAll(); h.runFrames(); await pending;
  assert.deepEqual(h.notifications[1], { action: 'replaceAll', replacedCount: 2, documentId: 'source' });
  assert.equal(h.notifications.length, 2); assert.equal(h.controller.getSnapshot().notice.params.count, 2);
});

test('preview, next, collect, zero matches and invalid regular expression do not notify', async t => {
  const h = fixture(t); h.open(); h.runTimers(); h.controller.next(); h.controller.findAll();
  h.open('missing'); h.controller.replaceCurrent(); await h.controller.replaceAll();
  h.open('['); h.controller.setRegex(true); h.controller.replaceCurrent(); await h.controller.replaceAll();
  assert.deepEqual(h.notifications, []);
});

test('cancelled partially applied batch and denied mid-batch writes never announce full success', async t => {
  for (const change of ['cancel', 'read-only', 'model', 'target', 'dispose']) {
    const h = fixture(t, 'a '.repeat(1003)); h.open(); const pending = h.controller.replaceAll();
    assert.equal(h.frames.size, 1);
    if (change === 'cancel') h.controller.closePanel();
    if (change === 'read-only') { h.entry.metadata.readOnlyInEditor = true; h.session.publish(); }
    if (change === 'model') h.model.setValue('external text');
    if (change === 'target') { h.session.newDocument(); h.session.activate(h.session.getSnapshot().documents.at(-1).id); }
    if (change === 'dispose') h.controller.dispose();
    h.runFrames(); assert.equal((await pending).cancelled, true, change); assert.deepEqual(h.notifications, [], change);
  }
});

test('late duplicate completed results and old model callbacks cannot create a second notification', async t => {
  const h = fixture(t); h.open(); const lease = h.controller.lease; h.controller.replaceCurrent();
  const result = { action: 'replaceOne', totalMatches: 2, currentMatch: 1, replacedCount: 1 };
  h.controller.receive(lease, 'searchResult', result); h.controller.receive(lease, 'searchResult', result);
  assert.equal(h.notifications.length, 1);
  h.session.newDocument(); const id = h.session.getSnapshot().documents.at(-1).id; h.session.activate(id);
  h.controller.receive(lease, 'searchResult', { ...result, action: 'replaceAll', replacedCount: 999 });
  assert.equal(h.notifications.length, 1);
});

test('an emitted result still needs an uncancelled matching replace-all return before notification', async t => {
  for (const outcome of ['cancelled', 'wrong-count', 'failed']) {
    const h = fixture(t); h.open(); const lease = h.controller.lease;
    h.controller.engine.replaceAll = async () => {
      h.controller.receive(lease, 'searchResult', { action: 'replaceAll', totalMatches: 0, currentMatch: 0, replacedCount: 3 });
      if (outcome === 'failed') throw new Error('failed after result');
      return { replacedCount: outcome === 'wrong-count' ? 1 : 3, cancelled: outcome === 'cancelled' };
    };
    await h.controller.replaceAll(); assert.deepEqual(h.notifications, [], outcome);
  }
});

test('changing targets after the engine result but before its promise settles discards the stale completion', async t => {
  const h = fixture(t); h.open(); const pending = h.controller.replaceAll();
  // A short batch emits during its async engine call, before the controller awaits it.
  h.session.newDocument(); h.session.activate(h.session.getSnapshot().documents.at(-1).id);
  await pending; await flushSearchMicrotasks(); assert.deepEqual(h.notifications, []);
});
