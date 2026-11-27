import test from 'node:test';
import assert from 'node:assert/strict';
import { SEARCH_HISTORY_KEY, readSearchHistory, rememberSearch, writeSearchHistory } from './searchHistory.js';
import { EditorSearchController } from './EditorSearchController.js';

function memoryStorage(initial) {
  const values = new Map(initial === undefined ? [] : [[SEARCH_HISTORY_KEY, initial]]);
  const calls = [];
  return {
    values, calls,
    getItem(key) { calls.push(['get', key]); return values.get(key) ?? null; },
    setItem(key, value) { calls.push(['set', key, value]); values.set(key, value); },
    removeItem(key) { calls.push(['remove', key]); values.delete(key); },
  };
}

test('history loading trims terms, keeps exact distinct spelling, and returns only the first ten entries', () => {
  const storage = memoryStorage(JSON.stringify([' cat ', '', 'cat', 'Cat', '\t犬🙂\n', '犬🙂',
    'item-1', 'item-2', 'item-3', 'item-4', 'item-5', 'item-6', 'item-7', 'item-8']));
  assert.deepEqual(readSearchHistory(storage), {
    history: ['cat', 'Cat', '犬🙂', 'item-1', 'item-2', 'item-3', 'item-4', 'item-5', 'item-6', 'item-7'],
    warning: false,
  });
  assert.deepEqual(storage.calls, [['get', SEARCH_HISTORY_KEY]]);
  assert.equal(storage.values.get(SEARCH_HISTORY_KEY).includes(' cat '), true);
});

test('remembering a search trims it, moves an exact duplicate to the front, and keeps ten without mutating old history', () => {
  const original = Array.from({ length: 10 }, (_, index) => `item-${index}`);
  const moved = rememberSearch(original, '\titem-7\n');
  assert.deepEqual(moved, ['item-7', 'item-0', 'item-1', 'item-2', 'item-3', 'item-4',
    'item-5', 'item-6', 'item-8', 'item-9']);
  const added = rememberSearch(moved, ' NEW ');
  assert.equal(added.length, 10);
  assert.equal(added[0], 'NEW');
  assert.equal(added.includes('item-9'), false);
  assert.deepEqual(original, Array.from({ length: 10 }, (_, index) => `item-${index}`));
  assert.deepEqual(rememberSearch(['cat', 'Cat'], 'cat'), ['cat', 'Cat']);
  assert.deepEqual(rememberSearch(['cat', 'Cat'], 'Cat'), ['Cat', 'cat']);
  assert.equal(rememberSearch(original, ' \t\n'), original);
});

test('history storage round-trips quotes, literal backslashes, Unicode, and embedded newlines', () => {
  const storage = memoryStorage();
  const history = ['\\bcat\\b', 'a "quoted" value', '中文🙂', 'first\nsecond', '$& {literal}'];
  assert.equal(writeSearchHistory(storage, history), true);
  assert.equal(storage.values.get(SEARCH_HISTORY_KEY), JSON.stringify(history));
  assert.deepEqual(readSearchHistory(storage), { history, warning: false });
  assert.deepEqual(history, ['\\bcat\\b', 'a "quoted" value', '中文🙂', 'first\nsecond', '$& {literal}']);
});

test('malformed JSON and non-string history items report a warning without rewriting the saved value', () => {
  for (const stored of ['{bad JSON', 'null', '"term"', '{}', '42', '["good",null]', '["good",7]', '[{}]']) {
    const storage = memoryStorage(stored);
    assert.deepEqual(readSearchHistory(storage), { history: [], warning: true }, stored);
    assert.equal(storage.values.get(SEARCH_HISTORY_KEY), stored);
    assert.deepEqual(storage.calls, [['get', SEARCH_HISTORY_KEY]]);
  }
  assert.deepEqual(readSearchHistory(memoryStorage()), { history: [], warning: false });
});

test('storage read exceptions and throwing getItem properties become warnings without stopping search', () => {
  const methodFailure = { getItem() { throw new Error('generated read denied'); } };
  const propertyFailure = Object.defineProperty({}, 'getItem', {
    get() { throw new Error('generated property denied'); },
  });
  for (const storage of [methodFailure, propertyFailure]) {
    assert.deepEqual(readSearchHistory(storage), { history: [], warning: true });
  }
  assert.deepEqual(readSearchHistory(null), { history: [], warning: false });
  assert.equal(writeSearchHistory(null, ['cat']), false);
});

test('write and clear exceptions, including throwing method properties, return false and preserve existing data', () => {
  const value = JSON.stringify(['old-term']);
  for (const failure of ['method', 'property']) {
    const storage = memoryStorage(value);
    for (const operation of ['setItem', 'removeItem']) {
      if (failure === 'method') storage[operation] = () => { throw new Error(`generated ${operation} denied`); };
      else Object.defineProperty(storage, operation, { get() { throw new Error(`generated ${operation} property denied`); } });
    }
    assert.equal(writeSearchHistory(storage, ['new-term']), false);
    assert.equal(storage.values.get(SEARCH_HISTORY_KEY), value);
    assert.equal(writeSearchHistory(storage, []), false);
    assert.equal(storage.values.get(SEARCH_HISTORY_KEY), value);
  }
});

test('clearing history removes its storage key instead of saving an empty array', () => {
  const storage = memoryStorage(JSON.stringify(['cat', '犬🙂']));
  assert.equal(writeSearchHistory(storage, []), true);
  assert.equal(storage.values.has(SEARCH_HISTORY_KEY), false);
  assert.deepEqual(storage.calls, [['remove', SEARCH_HISTORY_KEY]]);
  assert.deepEqual(readSearchHistory(storage), { history: [], warning: false });
});

function controllerFixture(storage) {
  const model = { isDisposed: () => false, getVersionId: () => 1 };
  const entry = { buffer: model, metadata: { name: 'generated.txt', readOnlyInEditor: false, saving: false } };
  const session = { entries: new Map([['generated', entry]]), saves: new Map(), diskReads: new Map(),
    subscribe: () => () => {}, disposed: false, restoring: false };
  const editor = { getModel: () => model, getRawOptions: () => ({ readOnly: false }), focus() {} };
  const target = { documentId: 'generated', model, editor, role: 'primary' };
  const requests = [];
  const controller = new EditorSearchController({ session, getTarget: () => target, storage,
    engineFactory: () => ({ dispose() {}, cancelPending() {}, clearDecorations() {},
      preview() {}, findNext(request) { requests.push(request); } }) });
  controller.connect();
  return { controller, requests };
}

test('the controller remembers resolved word-match expressions and raw explicit regex expressions', () => {
  const storage = memoryStorage();
  const { controller, requests } = controllerFixture(storage);
  try {
    controller.setQuery('a.b');
    controller.selectMatchMode('wholeWord');
    controller.next();
    assert.equal(requests[0].query, '\\ba\\.b\\b');
    assert.deepEqual(controller.getSnapshot().history, ['\\ba\\.b\\b']);
    assert.deepEqual(readSearchHistory(storage).history, ['\\ba\\.b\\b']);
    controller.setRegex(true);
    controller.setQuery('  a.*b  ');
    controller.next();
    assert.equal(requests[1].query, '  a.*b  ');
    assert.deepEqual(controller.getSnapshot().history, ['a.*b', '\\ba\\.b\\b']);
    assert.deepEqual(readSearchHistory(storage).history, ['a.*b', '\\ba\\.b\\b']);
  } finally { controller.dispose(); }
});

test('failed persistence keeps the in-memory search history usable and publishes a warning', () => {
  const storage = memoryStorage(JSON.stringify(['old']));
  storage.setItem = () => { throw new Error('generated disk full'); };
  storage.removeItem = () => { throw new Error('generated remove denied'); };
  const { controller, requests } = controllerFixture(storage);
  try {
    controller.setQuery('new');
    controller.next();
    assert.equal(requests[0].query, 'new');
    assert.deepEqual(controller.getSnapshot().history, ['new', 'old']);
    assert.equal(controller.getSnapshot().storageWarning, true);
    assert.deepEqual(readSearchHistory(storage).history, ['old']);
    controller.clearHistory();
    assert.deepEqual(controller.getSnapshot().history, []);
    assert.equal(controller.getSnapshot().storageWarning, true);
    assert.deepEqual(readSearchHistory(storage).history, ['old']);
  } finally { controller.dispose(); }
});

test('controller history clearing removes the persisted key and accepts future search terms', () => {
  const storage = memoryStorage(JSON.stringify(['old']));
  const { controller } = controllerFixture(storage);
  try {
    controller.clearHistory();
    assert.deepEqual(controller.getSnapshot().history, []);
    assert.equal(controller.getSnapshot().storageWarning, false);
    assert.equal(storage.values.has(SEARCH_HISTORY_KEY), false);
    controller.setQuery('after clear');
    controller.next();
    assert.deepEqual(readSearchHistory(storage).history, ['after clear']);
  } finally { controller.dispose(); }
});
