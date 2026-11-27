import test from 'node:test';
import assert from 'node:assert/strict';
import { getStableResource } from './reactResourceLifetime.js';

const settle = () => Promise.resolve();

test('rerender and changed creator identity retain one resource for the same dependencies', () => {
  const ref = { current: null }, session = {};
  let creates = 0;
  const first = getStableResource(ref, [session, undefined], () => ({ id: ++creates }));
  const second = getStableResource(ref, [session, undefined], () => ({ id: ++creates }));
  assert.equal(first, second);
  assert.equal(first.resource.id, 1);
  assert.equal(creates, 1);
});

test('synchronous cleanup then effect replay cancels pending disposal', async () => {
  const ref = { current: null };
  let disposals = 0;
  const lease = getStableResource(ref, [], () => ({ dispose: () => disposals++ }));
  const oldRelease = lease.retain();
  oldRelease();
  const release = lease.retain();
  await settle();
  assert.equal(disposals, 0);
  release();
  await settle();
  assert.equal(disposals, 1);
});

test('actual unmount disposes exactly once after the current cleanup stack', async () => {
  const order = [];
  const lease = getStableResource({ current: null }, [], () => ({ dispose: () => order.push('dispose') }));
  const release = lease.retain();
  release(); release();
  order.push('detach child editors');
  assert.deepEqual(order, ['detach child editors']);
  await settle();
  release();
  await settle();
  assert.deepEqual(order, ['detach child editors', 'dispose']);
  assert.throws(lease.retain, /disposed/);
});

test('obsolete cleanup cannot release a newer attachment of the same resource', async () => {
  let disposals = 0;
  const lease = getStableResource({ current: null }, [], () => ({ dispose: () => disposals++ }));
  const staleRelease = lease.retain();
  const release = lease.retain();
  staleRelease();
  await settle();
  assert.equal(disposals, 0);
  release();
  await settle();
  assert.equal(disposals, 1);
});

test('dependency changes create a separate resource and only dispose the retired one', async () => {
  const ref = { current: null }, firstSession = {}, nextSession = {};
  const disposed = [];
  const first = getStableResource(ref, [firstSession], () => ({ id: 'first' }), (value) => disposed.push(value.id));
  const releaseFirst = first.retain();
  const next = getStableResource(ref, [nextSession], () => ({ id: 'next' }), (value) => disposed.push(value.id));
  const releaseNext = next.retain();
  releaseFirst();
  await settle();
  assert.notEqual(first.resource, next.resource);
  assert.deepEqual(disposed, ['first']);
  assert.equal(getStableResource(ref, [nextSession], () => assert.fail('must reuse')).resource, next.resource);
  releaseNext();
  await settle();
  assert.deepEqual(disposed, ['first', 'next']);
});

test('dependency snapshots cannot be changed through the caller array', () => {
  const ref = { current: null }, dependencies = ['first'];
  const first = getStableResource(ref, dependencies, () => 'first', () => {});
  dependencies[0] = 'next';
  assert.equal(getStableResource(ref, ['first'], () => assert.fail()).resource, first.resource);
  assert.equal(getStableResource(ref, dependencies, () => 'next').resource, 'next');
});
