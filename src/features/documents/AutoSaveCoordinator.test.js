import test from 'node:test';
import assert from 'node:assert/strict';
import { AutoSaveCoordinator, AUTO_SAVE_INTERVALS, autoSaveInterval } from './AutoSaveCoordinator.js';
import { setup } from './documentTestSupport.js';
import { captureOpenTabs } from './sessionRecovery.js';

function clock() {
  let count = 0;
  const timers = new Map();
  return {
    timers,
    setTimer(callback, delay) { const id = ++count; timers.set(id, { callback, delay }); return id; },
    clearTimer(id) { timers.delete(id); },
    async fire() {
      const [id, timer] = timers.entries().next().value;
      timers.delete(id);
      await timer.callback();
    },
    delay() { return timers.values().next().value?.delay; },
  };
}

function disk(session, id = 'disk') {
  session.add({ id, path: `/${id}.txt`, name: `${id}.txt`, text: 'original', encoding: 'utf-8', version: 'v1' });
  session.getBuffer(id).setValue('changed');
  return session.entries.get(id);
}

function response(request, warning = null) {
  return { document: { id: request.id, path: `/${request.id}.txt`, name: `${request.id}.txt`,
    encoding: request.encoding, version: 'v2', bom: false }, warning };
}

test('default timers retain the browser global receiver instead of the coordinator receiver', () => {
  const originalSet = globalThis.setTimeout;
  const originalClear = globalThis.clearTimeout;
  const delays = [], cleared = [];
  globalThis.setTimeout = function (callback, delay) {
    assert.equal(this, globalThis, 'browser timers require their global receiver');
    assert.equal(typeof callback, 'function');
    delays.push(delay);
    return delays.length;
  };
  globalThis.clearTimeout = function (id) {
    assert.equal(this, globalThis, 'browser timer cancellation requires its global receiver');
    cleared.push(id);
  };
  try {
    const { session } = setup();
    const coordinator = new AutoSaveCoordinator(session);
    coordinator.start();
    coordinator.setInterval(10);
    coordinator.dispose();
    assert.deepEqual(delays, [30000, 10000]);
    assert.deepEqual(cleared, [1, 2]);
  } finally {
    globalThis.setTimeout = originalSet;
    globalThis.clearTimeout = originalClear;
  }
});

test('intervals restart one timer, zero disables it and cancelled callbacks cannot save', async () => {
  assert.deepEqual(AUTO_SAVE_INTERVALS, [0, 10, 30, 60, 300]);
  for (const value of AUTO_SAVE_INTERVALS) assert.equal(autoSaveInterval(value), value);
  for (const value of [-1, 20, '30', undefined]) assert.equal(autoSaveInterval(value), 30);
  let writes = 0;
  const { session } = setup({ autoSaveDocument: async (request) => { writes += 1; return response(request); } });
  disk(session);
  const timers = clock();
  const coordinator = new AutoSaveCoordinator(session, timers);
  coordinator.start();
  assert.equal(timers.delay(), 30000);
  const stale = timers.timers.values().next().value.callback;
  coordinator.setInterval(10);
  assert.equal(timers.timers.size, 1);
  assert.equal(timers.delay(), 10000);
  await stale();
  assert.equal(writes, 0);
  assert.equal(timers.timers.size, 1);
  await timers.fire();
  assert.equal(writes, 1);
  assert.equal(timers.delay(), 10000);
  coordinator.setInterval(0);
  assert.equal(timers.timers.size, 0);
  assert.equal(await coordinator.run(), false);
  coordinator.dispose();
});

test('dirty disk documents save sequentially while clean and editor-readonly documents are skipped', async () => {
  const calls = [];
  let active = 0, peak = 0;
  const { session } = setup({ autoSaveDocument: async (request) => {
    active += 1; peak = Math.max(peak, active); calls.push(request.id);
    await Promise.resolve(); active -= 1; return response(request);
  } });
  disk(session, 'first');
  disk(session, 'second');
  disk(session, 'editor-readonly').metadata.readOnlyInEditor = true;
  session.add({ id: 'clean', path: '/clean.txt', name: 'clean.txt', text: 'clean' });
  session.activate('second');
  const coordinator = new AutoSaveCoordinator(session);
  assert.equal(await coordinator.run(), false);
  assert.deepEqual(calls, ['first', 'second']);
  assert.equal(peak, 1);
  assert.equal(session.entries.get('editor-readonly').metadata.dirty, true);
  assert.deepEqual(coordinator.getSnapshot().status, { kind: 'saved', documentId: 'second', name: 'second.txt', revision: 1 });
});

test('disk-readonly text remains editable and automatic save reports named native permission failures instead of silently skipping', async () => {
  const requests = [];
  let writable = false;
  const { session } = setup({ autoSaveDocument: async (request) => {
    requests.push(request);
    if (!writable) throw { code: 'readOnly', detail: 'permission denied' };
    return response(request);
  } });
  const entry = disk(session, 'permission');
  entry.metadata.readOnly = true;
  entry.buffer.setValue('new editable text');
  const coordinator = new AutoSaveCoordinator(session);
  assert.equal(await coordinator.run(), false);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].text, 'new editable text');
  assert.equal(entry.buffer.getValue(), 'new editable text');
  assert.equal(entry.metadata.dirty, true);
  assert.equal(entry.metadata.version, 'v1');
  assert.deepEqual(coordinator.getSnapshot().warning, { code: 'readOnly', detail: 'permission denied',
    documentId: 'permission', name: 'permission.txt', count: 1 });
  assert.equal(coordinator.getSnapshot().status, null);
  writable = true;
  await coordinator.run();
  assert.equal(requests.length, 2);
  assert.equal(entry.metadata.dirty, false);
  assert.equal(coordinator.getSnapshot().warning, null);
});

test('manual saving postpones automatic saving by one second instead of overlapping', async () => {
  let finish;
  const calls = [];
  const { session } = setup({ saveDocument: (request) => new Promise((resolve) => {
    finish = () => resolve(response(request).document);
  }), autoSaveDocument: async (request) => { calls.push(request.id); return response(request); } });
  disk(session, 'manual');
  disk(session, 'automatic');
  const manual = session.save('manual');
  const timers = clock();
  const coordinator = new AutoSaveCoordinator(session, timers);
  coordinator.start();
  await timers.fire();
  assert.deepEqual(calls, []);
  assert.equal(timers.delay(), 1000);
  finish(); await manual;
  await timers.fire();
  assert.deepEqual(calls, ['automatic']);
  assert.equal(timers.delay(), 30000);
  coordinator.dispose();
});

test('a second run during a slow save does not start another request and newer editing stays dirty', async () => {
  let finish, captured;
  const { session } = setup({ autoSaveDocument: (request) => {
    captured = request; return new Promise((resolve) => { finish = () => resolve(response(request)); });
  } });
  const entry = disk(session);
  const coordinator = new AutoSaveCoordinator(session);
  const running = coordinator.run();
  assert.equal(await coordinator.run(), true);
  entry.buffer.setValue('newer text');
  finish(); await running;
  assert.equal(captured.text, 'changed');
  assert.equal(entry.buffer.getValue(), 'newer text');
  assert.equal(entry.metadata.dirty, true);
  assert.equal(entry.metadata.version, 'v2');
  assert.equal(entry.metadata.lastSaveKind, 'automatic');
  assert.equal(coordinator.getSnapshot().status.revision, 1);
  assert.equal(entry.metadata.revision, 2);
});

test('history warnings report a successful body save while failed and conflicting files stay dirty', async () => {
  const { session } = setup({ autoSaveDocument: async (request) => {
    if (request.id === 'history') return response(request, { code: 'snapshot', detail: 'history unavailable' });
    throw { code: request.id === 'conflict' ? 'externalChange' : 'io', detail: 'not written' };
  } });
  for (const id of ['history', 'conflict', 'failed']) disk(session, id);
  const coordinator = new AutoSaveCoordinator(session);
  await coordinator.run();
  assert.equal(session.entries.get('history').metadata.dirty, false);
  assert.equal(session.entries.get('conflict').metadata.dirty, true);
  assert.equal(session.entries.get('failed').metadata.dirty, true);
  assert.deepEqual(coordinator.getSnapshot().warning, { code: 'snapshot', detail: 'history unavailable',
    documentId: 'history', name: 'history.txt', count: 3 });
  assert.equal(session.saves.size, 0);
});

test('native busy and pending disk reads retry rather than reporting a save failure', async () => {
  const { session } = setup({ autoSaveDocument: async () => { throw { code: 'saveBusy' }; } });
  disk(session);
  const coordinator = new AutoSaveCoordinator(session);
  assert.equal(await coordinator.run(), true);
  assert.equal(coordinator.getSnapshot().warning, null);
  session.diskReads.add('disk');
  session.platform.autoSaveDocument = () => assert.fail('must not race a reload');
  assert.equal(await coordinator.run(), true);
});

test('untitled text only flushes recovery and preserves dirty without a save dialog', async () => {
  let flushed = 0;
  const { session, id, buffer } = setup({ saveDocument: () => assert.fail('no save dialog'),
    autoSaveDocument: () => assert.fail('no native new-file save') });
  buffer.setValue('draft');
  session.recoveryReady = true;
  session.flushRecovery = async () => { flushed += 1; buffer.setValue('newer draft'); };
  const coordinator = new AutoSaveCoordinator(session);
  await coordinator.run();
  assert.equal(flushed, 1);
  assert.equal(session.entries.get(id).metadata.dirty, true);
  assert.deepEqual(coordinator.getSnapshot().status, { kind: 'draftSaved', documentId: id, name: 'Untitled-1', revision: 1 });
  assert.equal(session.entries.get(id).metadata.revision, 2);
});

test('failed startup recovery cannot overwrite drafts and flush failures produce a warning', async () => {
  let flushed = 0;
  const { session, buffer } = setup();
  buffer.setValue('draft');
  session.flushRecovery = async () => { flushed += 1; };
  session.restoreWarning = 'unreadable recovery';
  const coordinator = new AutoSaveCoordinator(session);
  await coordinator.run();
  assert.equal(flushed, 0);
  assert.equal(coordinator.getSnapshot().warning.code, 'session');
  session.recoveryReady = true;
  session.flushRecovery = async () => { session.persistenceWarning = 'full disk'; };
  await coordinator.run();
  assert.equal(coordinator.getSnapshot().warning.detail, 'full disk');
  assert.equal(coordinator.getSnapshot().status, null);
});

test('a failed recovery write clears a previous draft success even when its revision has not changed', async () => {
  for (const failure of ['warning', 'throw', 'unready']) {
    const { session, id, buffer } = setup();
    buffer.setValue('same draft');
    session.recoveryReady = true;
    session.flushRecovery = async () => {};
    const coordinator = new AutoSaveCoordinator(session);
    await coordinator.run();
    const revision = session.entries.get(id).metadata.revision;
    assert.equal(coordinator.getSnapshot().status.kind, 'draftSaved');
    assert.equal(coordinator.getSnapshot().status.revision, revision);
    if (failure === 'warning') session.flushRecovery = async () => { session.persistenceWarning = 'disk full'; };
    else if (failure === 'throw') session.flushRecovery = async () => { throw { code: 'session', detail: 'disk full' }; };
    else { session.recoveryReady = false; session.restoreWarning = 'recovery unavailable'; }
    await coordinator.run();
    assert.equal(session.entries.get(id).metadata.revision, revision);
    assert.equal(coordinator.getSnapshot().warning.code, 'session');
    assert.equal(coordinator.getSnapshot().status, null);
    assert.equal(session.entries.get(id).metadata.dirty, true);
  }
});

test('a failed disk save clears that document success while a history-only failure retains successful body status', async () => {
  const { session } = setup({ autoSaveDocument: async (request) => response(request) });
  const entry = disk(session);
  const coordinator = new AutoSaveCoordinator(session);
  await coordinator.run();
  const revision = entry.metadata.revision;
  assert.equal(coordinator.getSnapshot().status.kind, 'saved');
  entry.metadata.dirty = true;
  session.platform.autoSaveDocument = async () => { throw { code: 'io', detail: 'not written' }; };
  await coordinator.run();
  assert.equal(entry.metadata.revision, revision);
  assert.equal(coordinator.getSnapshot().warning.code, 'io');
  assert.equal(coordinator.getSnapshot().status, null);
  assert.equal(entry.metadata.dirty, true);
  session.platform.autoSaveDocument = async (request) => response(request, { code: 'snapshot', detail: 'history unavailable' });
  await coordinator.run();
  assert.equal(coordinator.getSnapshot().warning.code, 'snapshot');
  assert.deepEqual(coordinator.getSnapshot().status, { kind: 'saved', documentId: 'disk', name: 'disk.txt', revision });
  assert.equal(entry.metadata.dirty, false);
});

test('a failed save for another document does not erase an unrelated successful status', async () => {
  const { session } = setup({ autoSaveDocument: async (request) => response(request) });
  disk(session, 'saved');
  const coordinator = new AutoSaveCoordinator(session);
  await coordinator.run();
  const savedStatus = coordinator.getSnapshot().status;
  disk(session, 'failed');
  session.platform.autoSaveDocument = async () => { throw { code: 'externalChange', detail: 'not written' }; };
  await coordinator.run();
  assert.equal(coordinator.getSnapshot().warning.documentId, 'failed');
  assert.deepEqual(coordinator.getSnapshot().status, savedStatus);
});

test('switching the active tab during a draft flush does not display a success for the previous tab', async () => {
  const { session, id, buffer } = setup();
  buffer.setValue('draft');
  const other = session.newDocument();
  session.activate(id);
  session.recoveryReady = true;
  session.flushRecovery = async () => session.activate(other);
  const coordinator = new AutoSaveCoordinator(session);
  await coordinator.run();
  assert.equal(coordinator.getSnapshot().status, null);
});

test('late responses after removing a document cannot mutate a replacement or publish its warning', async () => {
  let finish;
  const { session } = setup({ autoSaveDocument: (request) => new Promise((resolve) => {
    finish = () => resolve(response(request, { code: 'snapshot', detail: 'late' }));
  }) });
  disk(session);
  const coordinator = new AutoSaveCoordinator(session);
  const running = coordinator.run();
  session.remove('disk');
  const replacement = disk(session);
  finish(); await running;
  assert.equal(replacement.metadata.version, 'v1');
  assert.equal(replacement.metadata.dirty, true);
  assert.equal(coordinator.getSnapshot().warning, null);
});

test('dispose cancels timers and suppresses late completion notifications', async () => {
  let finish;
  const { session } = setup({ autoSaveDocument: (request) => new Promise((resolve) => {
    finish = () => resolve(response(request));
  }) });
  disk(session);
  const timers = clock();
  const coordinator = new AutoSaveCoordinator(session, timers);
  let publications = 0;
  coordinator.subscribe(() => { publications += 1; });
  coordinator.start();
  const running = timers.fire();
  coordinator.dispose();
  const before = publications;
  finish(); await running;
  assert.equal(publications, before);
  assert.equal(timers.timers.size, 0);
  coordinator.start();
  assert.equal(timers.delay(), 30000);
  coordinator.dispose();
});

test('close, batch close and quit pause automatic saving while their decision is pending', async () => {
  for (const operation of ['close', 'batch', 'quit']) {
    let decide;
    let writes = 0;
    const { session } = setup({ autoSaveDocument: async (request) => { writes += 1; return response(request); } });
    disk(session);
    const prompt = () => new Promise((resolve) => { decide = resolve; });
    const pending = operation === 'close' ? session.close('disk', prompt)
      : operation === 'batch' ? session.closeTabs({ scope: 'all' }, prompt) : session.prepareQuit(prompt);
    await Promise.resolve(); await Promise.resolve();
    const coordinator = new AutoSaveCoordinator(session);
    assert.equal(session.autoSavePauseCount, 1);
    assert.equal(await coordinator.run(), true);
    assert.equal(writes, 0);
    decide('cancel');
    assert.equal(await pending, false);
    assert.equal(session.autoSavePauseCount, 0);
    assert.equal(await coordinator.run(), false);
    assert.equal(writes, 1);
  }
});

test('a document being released cannot start a new automatic save', async () => {
  let release;
  let writes = 0;
  const { session } = setup({ releaseDocument: () => new Promise((resolve) => { release = resolve; }),
    autoSaveDocument: async (request) => { writes += 1; return response(request); } });
  disk(session);
  const closing = session.close('disk', async () => 'discard');
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  const coordinator = new AutoSaveCoordinator(session);
  assert.equal(await coordinator.run(), true);
  assert.equal(writes, 0);
  release();
  assert.equal(await closing, true);
  assert.equal(session.entries.has('disk'), false);
  await coordinator.run();
  assert.equal(writes, 0);
});

test('six success, history-warning and failed save cycles retain a clean untitled tab and both recovery entries', async () => {
  const outcomes = [null, 'snapshot', null, 'snapshot', 'externalChange', 'io'];
  let writes = 0;
  const { session, id, buffer, released } = setup({ autoSaveDocument: async (request) => {
    const outcome = outcomes[writes++];
    if (outcome === 'externalChange' || outcome === 'io') throw { code: outcome, detail: 'not written' };
    const result = response(request, outcome ? { code: outcome, detail: 'history unavailable' } : null);
    result.document.version = `v${writes + 1}`;
    return result;
  } });
  const entry = disk(session);
  const removed = [];
  session.subscribeBeforeRemove((documentId) => removed.push(documentId));
  session.recoveryReady = true;
  session.flushRecovery = () => assert.fail('a clean untitled document does not request a draft flush');
  const timers = clock();
  const coordinator = new AutoSaveCoordinator(session, { ...timers, interval: 10 });
  coordinator.start();
  try {
    for (let index = 0; index < outcomes.length; index += 1) {
      entry.buffer.setValue(`edited text ${index}`);
      assert.equal(timers.delay(), 10000);
      await timers.fire();
      assert.deepEqual([...session.entries.keys()], [id, 'disk']);
      assert.equal(session.getBuffer(id), buffer);
      assert.equal(buffer.getValue(), '');
      assert.equal(session.entries.get(id).metadata.dirty, false);
      assert.equal(session.activeId, 'disk');
      assert.equal(captureOpenTabs(session).items.length, 2);
      assert.deepEqual(session.closed, []);
      assert.deepEqual(released, []);
      assert.deepEqual(removed, []);
      assert.equal(coordinator.getSnapshot().warning?.code ?? null, outcomes[index]);
    }
    assert.equal(writes, 6);
    assert.equal(entry.metadata.dirty, true);
  } finally { coordinator.dispose(); }
});
