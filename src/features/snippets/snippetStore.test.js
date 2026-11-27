import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSnippets } from './snippetDefaults.js';
import { createSnippetStore, SNIPPETS_STORAGE_KEY } from './snippetStore.js';

const idFactory = () => { let count = 0; return () => `00000000-0000-4000-8000-${String(++count).padStart(12, '0')}`; };
const data = (content = '') => ({ name: 'Generated', prefix: 'gen', content });
function storage(initial) {
  const values = new Map(initial === undefined ? [] : [[SNIPPETS_STORAGE_KEY, initial]]);
  const writes = [];
  return { values, writes, getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { writes.push({ key, value }); values.set(key, value); } };
}
const options = () => ({ now: new Date(2032, 0, 9), idFactory: idFactory() });

test('sixteen defaults have names, prefixes, content and unique IDs', () => {
  const defaults = createDefaultSnippets(options());
  assert.equal(defaults.length, 16);
  assert.equal(new Set(defaults.map(entry => entry.id)).size, 16);
  for (const entry of defaults) assert.ok(entry.name && entry.prefix && entry.content, entry.name);
});

test('missing or malformed records use defaults without writing or resetting a legitimate empty list', () => {
  for (const initial of [undefined, '{', 'null', '{}', '[{}]', '[{"id":"bad","name":"a","prefix":"","content":""}]']) {
    const local = storage(initial);
    assert.equal(createSnippetStore(local, options()).getSnapshot().snippets.length, 16);
    assert.equal(local.writes.length, 0);
  }
  const local = storage('[]');
  assert.deepEqual(createSnippetStore(local, options()).getSnapshot().snippets, []);
  assert.equal(local.writes.length, 0);
  assert.equal(createSnippetStore({ getItem() { throw Error('blocked'); } }, options()).getSnapshot().snippets.length, 16);
});

test('CRUD preserves raw blanks, duplicate prefixes, newlines and order with no number limit', () => {
  const local = storage('[]');
  const store = createSnippetStore(local, options());
  const added = store.add({ name: '  ', prefix: '', content: '' });
  assert.ok(added.id);
  assert.equal(added.name, '  ');
  for (let index = 0; index < 40; index++) store.add(data(`中文🙂\r\nrow ${index}\r\n`));
  assert.equal(store.getSnapshot().snippets.length, 41);
  const first = store.getSnapshot().snippets[0];
  assert.equal(store.update({ ...first, name: ' raw name ', prefix: ' same ', content: '甲\r乙\n丙\r\n' }), true);
  assert.equal(store.getSnapshot().snippets[0].prefix, ' same ');
  const reloaded = createSnippetStore(local, options());
  assert.deepEqual(reloaded.getSnapshot().snippets, store.getSnapshot().snippets);
  assert.equal(reloaded.remove(first.id), true);
  assert.equal(reloaded.getSnapshot().snippets.length, 40);
  assert.equal(reloaded.getSnapshot().snippets[0].content, '中文🙂\r\nrow 0\r\n');
});

test('snapshots are stable until changes, copied from callers and unsubscribe stops notifications', () => {
  const local = storage('[]');
  const store = createSnippetStore(local, options());
  const original = store.getSnapshot();
  assert.equal(store.getSnapshot(), original);
  let notified = 0;
  const unsubscribe = store.subscribe(() => notified++);
  const input = data('before');
  const created = store.add(input);
  input.content = 'outside mutation';
  assert.equal(created.content, 'before');
  assert.throws(() => { created.content = 'mutation'; }, TypeError);
  assert.throws(() => { store.getSnapshot().snippets.push(created); }, TypeError);
  assert.equal(notified, 1);
  unsubscribe();
  assert.equal(store.remove(created.id), true);
  assert.equal(notified, 1);
  const snapshot = store.getSnapshot();
  const writes = local.writes.length;
  assert.equal(store.remove(created.id), false);
  assert.equal(store.update(created), false);
  assert.equal(store.add({ name: null, prefix: '', content: '' }), null);
  assert.equal(store.getSnapshot(), snapshot);
  assert.equal(local.writes.length, writes);
});

test('failed storage preserves memory, reports a warning and can save again without losing changes', () => {
  const local = storage('[]');
  const write = local.setItem;
  local.setItem = () => { throw Error('full'); };
  const store = createSnippetStore(local, options());
  const created = store.add(data('still here'));
  assert.equal(store.getSnapshot().storageWarning, true);
  assert.equal(store.getSnapshot().snippets[0].content, 'still here');
  assert.equal(local.values.get(SNIPPETS_STORAGE_KEY), '[]');
  local.setItem = write;
  store.update({ ...created, content: 'saved later' });
  assert.equal(store.getSnapshot().storageWarning, false);
  assert.equal(createSnippetStore(local, options()).getSnapshot().snippets[0].content, 'saved later');
});

test('empty names and content remain typed data while unrelated fields never enter storage', () => {
  const local = storage('[]');
  const store = createSnippetStore(local, options());
  store.add({ name: '', prefix: '', content: '', hasProAccess: true, cloud: 'not a snippet field' });
  assert.deepEqual(Object.keys(JSON.parse(local.values.get(SNIPPETS_STORAGE_KEY))[0]), ['id', 'name', 'prefix', 'content']);
  assert.equal(createSnippetStore(local, options()).getSnapshot().snippets[0].name, '');
});
