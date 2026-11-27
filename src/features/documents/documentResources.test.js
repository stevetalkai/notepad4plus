import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocumentResources } from './documentResources.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { normalizedModel } from './undoableModelTestSupport.js';
import { documentText } from './formatOperations.js';

function setup() {
  let restores = 0, writes = 0;
  const platform = { restoreOpenTabs: async () => { restores++; return { documents: [], activeId: null }; },
    listRecentDocuments: async () => ({ recent: [] }), saveOpenTabs: async () => { writes++; }, releaseDocument: async () => {} };
  const holder = { current: null };
  const create = () => createDocumentResources({ createBuffer: ({ text }) => normalizedModel(text), platform });
  const lease = getStableResource(holder, [], create);
  return { holder, lease, create, restores: () => restores, writes: () => writes };
}

test('effect replay retains the live document session, dirty draft, undo stack and pending recovery owner', async () => {
  const context = setup(), lease = context.lease, resources = lease.resource;
  const release = lease.retain(); resources.start();
  await resources.session.restoreOpenTabs(); await Promise.resolve();
  const session = resources.session, id = session.activeId, model = session.getBuffer(id);
  model.pushStackElement();
  model.pushEditOperations([], [{ range: model.getFullModelRange(), text: 'first\r\nsecond' }]);
  model.pushStackElement();
  session.togglePin(id);
  release();
  const after = getStableResource(context.holder, [], context.create);
  const releaseAfter = after.retain(); after.resource.start();
  await Promise.resolve();
  assert.equal(after.resource, resources);
  assert.equal(session.disposed, false);
  assert.equal(session.getBuffer(id), model);
  assert.equal(session.entries.get(id).metadata.dirty, true);
  assert.equal(session.entries.get(id).metadata.pinned, true);
  assert.equal(context.restores(), 1);
  await session.flushRecovery(); assert.equal(context.writes(), 1);
  assert.equal(model.undo(), true); assert.equal(documentText(session.entries.get(id)), '');
  releaseAfter(); await Promise.resolve(); assert.equal(session.disposed, true);
});

test('actual unmount disposes the session and persistence once instead of restarting recovery', async () => {
  const context = setup(), lease = context.lease, resources = lease.resource;
  let disposals = 0;
  const original = resources.dispose;
  resources.dispose = () => { disposals++; original(); };
  const release = lease.retain(); resources.start();
  await resources.session.restoreOpenTabs(); await Promise.resolve();
  release(); release(); await Promise.resolve();
  assert.equal(disposals, 1); assert.equal(resources.session.disposed, true);
  assert.equal(resources.persistence.disposed, true);
  resources.start(); assert.equal(context.restores(), 1);
});
