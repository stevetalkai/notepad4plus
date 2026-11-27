import test from 'node:test';
import assert from 'node:assert/strict';
import { AutoSaveCoordinator } from './AutoSaveCoordinator.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { setup } from './documentTestSupport.js';

test('Fast Refresh keeps an in-flight automatic save and its single timer owner', async () => {
  let complete, writes = 0;
  const { session } = setup({ autoSaveDocument: request => { writes++; return new Promise(resolve => {
    complete = () => resolve({ document: { id: request.id, path: '/disk.txt', name: 'disk.txt',
      encoding: request.encoding, version: 'v2', bom: false } });
  }); } });
  session.add({ id: 'disk', path: '/disk.txt', name: 'disk.txt', text: 'original', encoding: 'utf-8', version: 'v1' });
  session.getBuffer('disk').setValue('changed');
  let timer = 0;
  const scheduled = new Set(), cleared = [];
  const ref = { current: null };
  const create = () => new AutoSaveCoordinator(session, { setTimer: () => { scheduled.add(++timer); return timer; },
    clearTimer: id => { cleared.push(id); scheduled.delete(id); } });
  const lease = getStableResource(ref, [session], create);
  const release = lease.retain(), coordinator = lease.resource;
  coordinator.start();
  const pending = coordinator.run();
  assert.equal(writes, 1); assert.equal(coordinator.running, true);
  release();
  const next = getStableResource(ref, [session], create), releaseNext = next.retain();
  next.resource.start(); await Promise.resolve();
  assert.equal(next.resource, coordinator); assert.equal(coordinator.disposed, false);
  assert.equal(coordinator.running, true); assert.equal(scheduled.size, 1); assert.deepEqual(cleared, []);
  complete(); await pending;
  assert.equal(session.entries.get('disk').metadata.dirty, false);
  assert.equal(coordinator.getSnapshot().status.kind, 'saved');
  releaseNext(); await Promise.resolve(); assert.equal(scheduled.size, 0); session.dispose();
});
