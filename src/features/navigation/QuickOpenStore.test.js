import test from 'node:test';
import assert from 'node:assert/strict';
import { QuickOpenStore } from './QuickOpenStore.js';
import { fixture, source, recent } from './quickOpenTestSupport.js';

test('snapshot starts in tag order followed by recent order and remains stable between changes', () => {
  const f = fixture(), store = new QuickOpenStore(f.session);
  assert.deepEqual(store.getSnapshot().items.map(({ id }) => id), [f.id, recent.id]);
  assert.equal(store.getSnapshot().query, '');
  assert.equal(store.getSnapshot(), store.getSnapshot());
  assert.equal(store.getSnapshot().recentWarning, null);
  store.dispose();
});

test('store publishes tag insertion, order, removal, renaming and recent updates without body access', () => {
  const f = fixture(), store = new QuickOpenStore(f.session); let updates = 0;
  const stop = store.subscribe(() => { updates++; });
  f.session.add(source);
  assert.deepEqual(store.getSnapshot().items.map(({ id }) => id), [f.id, source.id]);
  f.session.moveDocument(source.id, 0);
  assert.deepEqual(store.getSnapshot().items.map(({ id }) => id), [source.id, f.id]);
  const entry = f.session.entries.get(source.id); entry.metadata.name = 'new name';
  entry.buffer.getValue = () => { assert.fail('List metadata must not read body'); };
  f.session.publish();
  assert.equal(store.getSnapshot().items[0].name, 'new name');
  f.session.remove(source.id);
  assert.deepEqual(store.getSnapshot().items.map(({ id }) => id), [f.id, recent.id]);
  f.session.recent = [{ id: 'another', name: 'new.txt', path: '/generated/new.txt' }]; f.session.publish();
  assert.deepEqual(store.getSnapshot().items.map(({ id }) => id), [f.id, 'another']);
  assert.equal(updates, 5); stop(); store.dispose();
});

test('query retains spaces and updates only when its value changes; selection is not owned here', () => {
  const f = fixture(), store = new QuickOpenStore(f.session); let updates = 0;
  store.subscribe(() => { updates++; });
  store.setQuery(' a');
  assert.equal(store.getSnapshot().query, ' a');
  assert.deepEqual(store.getSnapshot().items, []);
  store.setQuery(' a'); assert.equal(updates, 1);
  store.setQuery('A.TXT'); assert.equal(store.getSnapshot().items[0].id, recent.id);
  assert.equal('selection' in store.getSnapshot(), false);
  assert.throws(() => store.setQuery(null), TypeError);
  assert.equal(store.getSnapshot().query, 'A.TXT'); store.dispose();
});

test('an opened path removes its recent candidate even when only the former recent title matched the query', () => {
  const f = fixture(); f.session.recent[0].name = 'recent-only';
  const store = new QuickOpenStore(f.session); store.setQuery('recent-only');
  assert.equal(store.getSnapshot().items.length, 1);
  f.session.add(source);
  assert.deepEqual(store.getSnapshot().items, []); store.dispose();
});

test('recent read warnings and later recovery update the same live store', async () => {
  let fail = true;
  const f = fixture({ listRecentDocuments: async () => {
    if (fail) throw { code: 'permission', detail: 'generated recent read failure' };
    return { documents: [recent], warning: null };
  } }), store = new QuickOpenStore(f.session);
  await f.session.refreshRecent();
  assert.equal(store.getSnapshot().recentWarning, 'generated recent read failure');
  assert.equal(store.getSnapshot().items.at(-1).id, recent.id);
  fail = false; await f.session.refreshRecent();
  assert.equal(store.getSnapshot().recentWarning, null); store.dispose();
});

test('unsubscribe and disposal stop notifications without disposing the session or cancelling requests', async () => {
  const f = fixture(), store = new QuickOpenStore(f.session); let updates = 0;
  const stop = store.subscribe(() => { updates++; });
  store.setQuery('a'); stop(); store.setQuery(''); assert.equal(updates, 1);
  const before = store.getSnapshot(), listeners = f.session.listeners.size;
  store.dispose(); store.dispose(); store.setQuery('new'); f.session.add(source);
  assert.equal(f.session.listeners.size, listeners - 1);
  assert.equal(store.getSnapshot(), before);
  assert.equal(f.session.disposed, false);
  store.subscribe(() => assert.fail('Disposed store notified'))();
  assert.equal((await f.open()).id, source.id);
});
