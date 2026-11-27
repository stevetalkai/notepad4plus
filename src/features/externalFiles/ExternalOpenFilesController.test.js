import test from 'node:test';
import assert from 'node:assert/strict';
import { ExternalOpenFilesController } from './ExternalOpenFilesController.js';
import { setup } from '../documents/documentTestSupport.js';
import { packageFixture, scriptPackage } from '../scripts/scriptPackageTestSupport.js';
import { deferred } from '../scripts/scriptTestSupport.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';

const item = (id, kind = 'scriptPackage') => ({ id, kind, fileName: `${id}.${kind === 'document' ? 'txt' : 'nppscript'}` });
const documentFile = id => ({ id, name: `${id}.txt`, path: `/${id}.txt`, text: 'native contents', encoding: 'utf-8' });
const flushScriptTasks = () => new Promise(resolve => setImmediate(resolve));
async function fixture(files = []) {
  const packages = await packageFixture(), documents = setup();
  const state = { files, blocked: false, errorWait: null, openWait: null, subscribeWait: null, finishError: null, listError: null };
  const calls = { order: [], finishes: [], errors: [], opened: 0, unsubscribed: 0 };
  let notify;
  Object.assign(documents.platform, packages.platform, {
    async onExternalOpenFiles(callback) {
      calls.order.push('subscribe'); notify = callback;
      if (state.subscribeWait) await state.subscribeWait.promise;
      calls.order.push('subscribed'); return () => { calls.unsubscribed++; };
    },
    async listExternalOpenFiles() {
      calls.order.push('list'); if (state.listError) throw state.listError;
      return structuredClone(state.files);
    },
    async openExternalDocument(id) { calls.order.push(`document:${id}`); return state.openWait ? state.openWait.promise : documentFile(id); },
    async readExternalScriptPackage(id) {
      calls.order.push(`package:${id}`);
      if (id === 'bad') throw { code: 'scriptPackageInvalid', detail: 'native diagnostic' };
      return scriptPackage({ name: id });
    },
    async finishExternalFile(id) {
      calls.finishes.push(id); if (state.finishError) throw state.finishError;
      state.files = state.files.filter(file => file.id !== id);
    },
  });
  packages.controller.platform = documents.platform;
  const controller = new ExternalOpenFilesController({ session: documents.session, packageController: packages.controller,
    getBlocked: () => state.blocked || packages.controller.protected(),
    onError: async error => { calls.errors.push(error); if (state.errorWait) await state.errorWait.promise; },
    onDocumentOpened: () => { calls.opened++; },
  });
  return { ...documents, packages, controller, state, calls, changed: () => notify(),
    async start() { await controller.connect(); await flushScriptTasks(); },
    dispose() { controller.dispose(); packages.controller.dispose(); documents.session.dispose(); },
  };
}

test('subscription is ready before first read; blockers wait, then documents precede packages and preserve dirty models', async () => {
  const f = await fixture([item('package'), item('doc-1', 'document')]);
  try {
    f.buffer.setValue('my unsaved text'); const model = f.buffer;
    f.state.subscribeWait = deferred(); f.state.blocked = true;
    const connecting = f.controller.connect(); await flushScriptTasks();
    assert.deepEqual(f.calls.order, ['subscribe']);
    f.state.subscribeWait.resolve(); await connecting; await flushScriptTasks();
    assert.deepEqual(f.calls.order, ['subscribe', 'subscribed']);
    f.state.blocked = false; f.controller.reconcile(); await flushScriptTasks();
    assert.deepEqual(f.calls.order.slice(0, 5), ['subscribe', 'subscribed', 'list', 'document:doc-1', 'list']);
    assert.equal(f.packages.controller.getSnapshot().candidate.name, 'package');
    assert.equal(f.session.getBuffer(f.id), model); assert.equal(model.getValue(), 'my unsaved text');
    assert.equal(f.session.entries.get(f.id).metadata.dirty, true);
    assert.equal(f.controller.getSnapshot().busy, false); assert.deepEqual(f.calls.finishes, ['doc-1']);
    f.packages.controller.close(); await flushScriptTasks();
    assert.deepEqual(f.calls.finishes, ['doc-1', 'package']);
  } finally { f.dispose(); }
});

test('an empty or drained queue stays idle across subscriber reconciliation and still receives later files', async () => {
  const f = await fixture(); let changes = 0;
  const unsubscribe = f.controller.subscribe(() => {
    if (++changes > 40) f.controller.dispose(); // Keep a broken render loop from starving the test process.
    else f.controller.reconcile();
  });
  try {
    await f.start();
    assert.equal(f.controller.disposed, false);
    assert.equal(f.controller.getSnapshot().busy, false);
    assert.equal(f.calls.order.filter(value => value === 'list').length, 1);
    f.state.files = [item('later', 'document')]; f.changed(); await flushScriptTasks();
    assert.deepEqual(f.calls.finishes, ['later']);
    assert.equal(f.controller.disposed, false);
    assert.equal(f.controller.getSnapshot().pendingCount, 0);
    const settled = changes;
    f.controller.reconcile(); await flushScriptTasks();
    assert.equal(changes, settled);
    assert.equal(f.controller.getSnapshot().busy, false);
  } finally { unsubscribe(); f.dispose(); }
});

test('bad package holds its named error until dismissal, then successful import advances exactly once without running code', async () => {
  const f = await fixture([item('bad'), item('good')]);
  try {
    f.state.errorWait = deferred(); await f.start();
    assert.deepEqual(f.calls.errors, [{ code: 'scriptPackageInvalid', detail: 'bad.nppscript' }]);
    assert.deepEqual(f.calls.finishes, []); assert.equal(f.packages.native.saves.length, 0);
    assert.equal(f.calls.order.includes('package:good'), false);
    f.state.errorWait.resolve(); await flushScriptTasks();
    assert.deepEqual(f.calls.finishes, ['bad']); assert.equal(f.packages.controller.getSnapshot().candidate.name, 'good');
    await f.packages.controller.confirm(); await flushScriptTasks();
    assert.deepEqual(f.calls.finishes, ['bad', 'good']); assert.equal(f.packages.native.saves.length, 1);
    assert.equal(f.packages.imported.length, 1); assert.equal(f.buffer.getValue(), '');
  } finally { f.dispose(); }
});

test('confirmed selection partial stays in the same candidate for retry; late persisted partial consumes only its native item', async () => {
  const f = await fixture([item('partial')]);
  try {
    await f.start(); f.packages.native.controls.onSave = (request, commit) => commit(request, { partial: true });
    assert.equal(await f.packages.controller.confirm(), false); await flushScriptTasks();
    assert.ok(f.packages.controller.getSnapshot().createdId); assert.deepEqual(f.calls.finishes, []);
    f.packages.native.controls.onSave = null;
    await f.packages.controller.confirm(); await flushScriptTasks(); assert.deepEqual(f.calls.finishes, ['partial']);
    assert.equal(f.packages.native.state.plugins.filter(plugin => plugin.id.startsWith('user.script.')).length, 1);
    f.state.files = [item('late')]; f.changed(); await flushScriptTasks();
    const write = deferred();
    f.packages.native.controls.onSave = async (request, commit) => { await write.promise; return commit(request, { partial: true }); };
    const confirming = f.packages.controller.confirm(); await flushScriptTasks();
    f.controller.dispose(); f.packages.controller.dispose(); write.resolve(); await confirming; await flushScriptTasks();
    assert.deepEqual(f.calls.finishes, ['partial', 'late']);
    assert.equal(f.packages.imported.length, 1);
  } finally { f.dispose(); }
});

test('document returned during a blocker waits; disposal releases only new native registrations and keeps queue entries', async () => {
  for (const existing of [false, true]) {
    const f = await fixture([item('queued', 'document')]);
    try {
      f.state.openWait = deferred(); await f.start();
      const file = documentFile(existing ? f.id : 'new-native');
      f.state.blocked = true; f.state.openWait.resolve(file); await flushScriptTasks();
      assert.deepEqual(f.calls.finishes, []); assert.equal(f.calls.opened, 0);
      f.controller.dispose(); f.session.dispose(); await flushScriptTasks();
      assert.deepEqual(f.released, existing ? [] : ['new-native']);
      assert.deepEqual(f.state.files.map(file => file.id), ['queued']);
    } finally { f.dispose(); }
  }
  const f = await fixture([item('queued', 'document')]);
  try {
    f.state.openWait = deferred(); await f.start(); f.session.dispose(); f.controller.dispose();
    f.state.openWait.resolve(documentFile(f.id)); await flushScriptTasks();
    assert.deepEqual(f.released, []); assert.deepEqual(f.calls.finishes, []);
  } finally { f.dispose(); }
});

test('finish/list errors pause without a retry loop; a later native change retries without reopening an accepted document', async () => {
  const f = await fixture([item('accepted', 'document')]);
  try {
    f.state.finishError = { code: 'externalOpenUnavailable', detail: 'native detail' }; await f.start();
    assert.equal(f.calls.opened, 1); assert.equal(f.calls.finishes.length, 1);
    for (let index = 0; index < 3; index++) { f.controller.reconcile(); await flushScriptTasks(); }
    assert.equal(f.calls.finishes.length, 1);
    f.state.finishError = null; f.changed(); await flushScriptTasks();
    assert.deepEqual(f.calls.finishes, ['accepted', 'accepted']); assert.equal(f.calls.opened, 1);
    f.state.listError = { code: 'externalOpenUnavailable' }; f.changed(); await flushScriptTasks();
    const lists = f.calls.order.filter(value => value === 'list').length;
    f.controller.reconcile(); await flushScriptTasks(); assert.equal(f.calls.order.filter(value => value === 'list').length, lists);
    f.state.listError = null; f.state.files = [item('new')]; f.changed(); await flushScriptTasks();
    assert.equal(f.packages.controller.getSnapshot().candidate.name, 'new');
  } finally { f.dispose(); }
});

test('StrictMode effect replay retains one subscription; late subscription completion after real disposal unlistens without reading', async () => {
  const f = await fixture();
  try {
    const lease = getStableResource({ current: null }, [], () => f.controller);
    const first = lease.retain(); await f.start(); first(); const second = lease.retain();
    await f.controller.connect(); await flushScriptTasks();
    assert.equal(f.calls.order.filter(value => value === 'subscribe').length, 1); assert.equal(f.calls.unsubscribed, 0);
    second(); await flushScriptTasks(); assert.equal(f.calls.unsubscribed, 1);
  } finally { f.dispose(); }
  const late = await fixture();
  try {
    late.state.subscribeWait = deferred(); const connecting = late.controller.connect();
    late.controller.dispose(); late.state.subscribeWait.resolve(); await connecting;
    assert.equal(late.calls.unsubscribed, 1); assert.equal(late.calls.order.includes('list'), false);
  } finally { late.dispose(); }
});
