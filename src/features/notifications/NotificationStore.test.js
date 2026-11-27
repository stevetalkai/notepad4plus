import test from 'node:test';
import assert from 'node:assert/strict';
import { NotificationStore } from './NotificationStore.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { setup } from '../documents/documentTestSupport.js';

function harness(session = { disposed: false, subscribe: () => () => {} }) {
  const timers = new Map(), callbacks = new Map(); let sequence = 0, now = 0;
  const store = new NotificationStore({ session,
    setTimeout(callback, delay) { const id = ++sequence; timers.set(id, { callback, due: now + delay }); callbacks.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id) });
  const advance = delay => {
    const until = now + delay;
    while (true) {
      const next = [...timers].sort((a, b) => a[1].due - b[1].due).find(([, timer]) => timer.due <= until);
      if (!next) break;
      const [id, timer] = next; now = timer.due; timers.delete(id); timer.callback();
    }
    now = until;
  };
  const show = count => store.replacementCompleted({ action: 'replaceAll', replacedCount: count });
  return { store, timers, callbacks, advance, show };
}

test('success queue preserves counts for 2.8 seconds and waits 320ms between each message', () => {
  const h = harness(), first = h.show(1), second = h.show(4), third = h.show(9);
  assert.equal(h.store.getSnapshot().current.id, first); assert.equal(h.store.getSnapshot().current.params.count, 1);
  h.advance(2799); assert.equal(h.store.getSnapshot().current.id, first);
  h.advance(1); assert.equal(h.store.getSnapshot().current, null);
  h.advance(319); assert.equal(h.store.getSnapshot().current, null);
  h.advance(1); assert.equal(h.store.getSnapshot().current.id, second); assert.equal(h.store.getSnapshot().current.params.count, 4);
  h.advance(3120); assert.equal(h.store.getSnapshot().current.id, third); assert.equal(h.store.getSnapshot().current.params.count, 9);
});

test('stale button, timeout and repeated dismissal cannot dismiss a newer queued notification', () => {
  const h = harness(), first = h.show(1), second = h.show(2), firstTimer = h.callbacks.get(1);
  assert.equal(h.store.dismiss(first), true); assert.equal(h.store.dismiss(first), false);
  const gap = h.callbacks.get(2); h.advance(320);
  assert.equal(h.store.getSnapshot().current.id, second);
  firstTimer(); gap(); assert.equal(h.store.dismiss(first), false);
  assert.equal(h.store.getSnapshot().current.id, second); h.advance(2800); assert.equal(h.store.getSnapshot().current, null);
});

test('a new success during the empty interval queues behind older messages and cannot bypass the gap', () => {
  const h = harness(), first = h.show(1), second = h.show(2);
  h.store.dismiss(first); const third = h.show(3);
  assert.equal(h.store.getSnapshot().current, null); h.advance(320);
  assert.equal(h.store.getSnapshot().current.id, second); h.advance(3120);
  assert.equal(h.store.getSnapshot().current.id, third);
});

test('invalid, empty, cancelled and non-replacement events do not create timers or notifications', () => {
  const h = harness();
  for (const result of [null, {}, { action: 'replaceOne', replacedCount: 0 }, { action: 'replaceAll', replacedCount: -1 },
    { action: 'replaceAll', replacedCount: 1.1 }, { action: 'replaceAll', replacedCount: 2, cancelled: true },
    { action: 'preview', replacedCount: 2 }, { action: 'collect', replacedCount: 2 }]) assert.equal(h.store.replacementCompleted(result), null);
  assert.equal(h.store.getSnapshot().current, null); assert.equal(h.timers.size, 0);
});

test('session disposal and resource cleanup cancel active timers, pending queue and late callback', () => {
  const { session } = setup(), h = harness(session); h.store.connect();
  h.show(1); h.show(2); const late = h.callbacks.get(1);
  session.dispose(); assert.equal(h.store.disposed, true); assert.equal(h.timers.size, 0);
  late(); assert.equal(h.show(3), null); assert.equal(h.store.getSnapshot().current, null);
  const next = harness(); const id = next.show(1); next.store.dismiss(id); const lateGap = next.callbacks.get(2);
  next.store.dispose(); lateGap(); assert.equal(next.timers.size, 0); assert.equal(next.store.getSnapshot().current, null);
});

test('StrictMode effect replay and Fast Refresh keep the session queue, real unmount cleans it once', async () => {
  const ref = { current: null }, h = harness(), session = h.store.session;
  const lease = getStableResource(ref, [session], () => h.store), release = lease.retain();
  const first = h.show(1); h.show(2); release();
  const refreshed = getStableResource(ref, [session], () => assert.fail('same session must reuse its queue'));
  const retained = refreshed.retain(); await Promise.resolve();
  assert.equal(h.store.disposed, undefined); assert.equal(h.store.getSnapshot().current.id, first);
  retained(); await Promise.resolve(); assert.equal(h.store.disposed, true); assert.equal(h.timers.size, 0);
});

test('subscribers may immediately dismiss or dispose without leaving a timer or skipping the queue gap', () => {
  const h = harness(); h.store.subscribe(() => { if (h.store.getSnapshot().current) h.store.dismiss(h.store.getSnapshot().current.id); });
  h.show(1); assert.equal(h.store.getSnapshot().current, null); assert.equal(h.timers.size, 1);
  h.advance(320); assert.equal(h.timers.size, 0);
  const second = harness(); second.store.subscribe(() => second.store.dispose()); second.show(1); assert.equal(second.timers.size, 0);
});

test('a dismiss handler retained from a replaced session cannot match the new session first message', () => {
  const old = harness(), next = harness(), oldId = old.show(1), nextId = next.show(2);
  assert.notEqual(oldId, nextId); assert.equal(next.store.dismiss(oldId), false);
  assert.equal(next.store.getSnapshot().current.id, nextId); old.store.dispose(); next.store.dispose();
});

test('script package success keeps the confirmed name and filename in the existing notification queue', () => {
  const h = harness(), name = '个人脚本 app.literal 🙂', fileName = '个人-script.nppscript';
  const imported = h.store.scriptPackageCompleted({ kind: 'import', name });
  const exported = h.store.scriptPackageCompleted({ kind: 'export', fileName });
  assert.equal(h.store.getSnapshot().current.id, imported);
  assert.equal(h.store.getSnapshot().current.localizationKey, 'app.imported_script_placeholder');
  assert.deepEqual(h.store.getSnapshot().current.params, { name });
  h.advance(3120);
  assert.equal(h.store.getSnapshot().current.id, exported);
  assert.equal(h.store.getSnapshot().current.localizationKey, 'app.exported_to_placeholder');
  assert.deepEqual(h.store.getSnapshot().current.params, { fileName });
  h.store.dispose();
  assert.equal(h.store.scriptPackageCompleted({ kind: 'import', name }), null);
  assert.equal(h.timers.size, 0);
});

test('invalid package completion events cannot produce a success notification', () => {
  const h = harness();
  for (const value of [null, {}, { kind: 'import' }, { kind: 'export', fileName: '' },
    { kind: 'pipeline', name: 'excluded' }]) assert.equal(h.store.scriptPackageCompleted(value), null);
  assert.equal(h.store.getSnapshot().current, null);
  assert.equal(h.timers.size, 0);
});

test('Markdown preview image copy uses the same short success queue and stops after disposal', () => {
  const h = harness(), id = h.store.copiedToClipboard();
  assert.equal(h.store.getSnapshot().current.id, id);
  assert.equal(h.store.getSnapshot().current.localizationKey, 'app.copied_to_clipboard');
  h.advance(2800); assert.equal(h.store.getSnapshot().current, null);
  h.store.dispose(); assert.equal(h.store.copiedToClipboard(), null);
});
