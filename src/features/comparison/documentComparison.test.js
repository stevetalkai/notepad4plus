import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { captureDocumentComparison, comparisonSourcesAvailable, comparisonUsesDocument } from './documentComparison.js';

function documents() {
  const result = setup();
  const otherId = result.session.add({ id: 'other', name: 'other.txt', text: 'other text' });
  result.session.activate(result.id);
  return { ...result, otherId };
}

test('comparison captures the active primary on the left and unsaved secondary on the right', () => {
  const { session, id, otherId } = documents();
  session.getBuffer(id).setValue('primary changes');
  session.getBuffer(otherId).setValue('secondary changes');
  const comparison = captureDocumentComparison(session, id, otherId);
  assert.deepEqual(comparison, {
    originalId: id, modifiedId: otherId, originalName: 'Untitled-1', modifiedName: 'other.txt',
    originalText: 'primary changes', modifiedText: 'secondary changes',
  });
  assert.equal(session.activeId, id);
  assert.equal(session.entries.get(id).metadata.dirty, true);
  assert.equal(session.entries.get(otherId).metadata.dirty, true);
});

test('comparison is an immutable text snapshot and never retains or changes source models', () => {
  const { session, id, otherId } = documents();
  const primary = session.getBuffer(id), secondary = session.getBuffer(otherId);
  const comparison = captureDocumentComparison(session, id, otherId);
  primary.setValue('later primary edit');
  secondary.setValue('later secondary edit');
  session.entries.get(otherId).metadata.name = 'renamed.txt';
  assert.equal(comparison.originalText, '');
  assert.equal(comparison.modifiedText, 'other text');
  assert.equal(comparison.modifiedName, 'other.txt');
  assert.equal(Object.isFrozen(comparison), true);
  assert.equal(Object.values(comparison).every((value) => typeof value === 'string'), true);
  assert.equal(session.getBuffer(id), primary);
  assert.equal(session.getBuffer(otherId), secondary);
});

test('comparing the same document is refused instead of exposing the same editable model on both sides', () => {
  const { session, id } = documents();
  session.getBuffer(id).setValue('same content');
  assert.throws(() => captureDocumentComparison(session, id, id), { code: 'comparisonSameDocument' });
});

test('an old primary ID cannot silently compare a different active tab', () => {
  const { session, id, otherId } = documents();
  session.activate(otherId);
  assert.throws(() => captureDocumentComparison(session, id, otherId), { code: 'comparisonPrimaryChanged' });
  assert.equal(captureDocumentComparison(session, otherId, id).originalId, otherId);
});

test('missing, disposed and restoring sources refuse comparison', () => {
  const { session, id, otherId } = documents();
  assert.throws(() => captureDocumentComparison(session, id, 'missing'), { code: 'comparisonUnavailable' });
  session.restoring = true;
  assert.throws(() => captureDocumentComparison(session, id, otherId), { code: 'comparisonUnavailable' });
  session.restoring = false;
  session.getBuffer(otherId).isDisposed = () => true;
  assert.throws(() => captureDocumentComparison(session, id, otherId), { code: 'comparisonUnavailable' });
  session.disposed = true;
  assert.throws(() => captureDocumentComparison(session, id, id), { code: 'comparisonUnavailable' });
});

test('a source close clears comparison before model disposal, while cancellation retains it', async () => {
  const { session, id, otherId } = documents();
  session.getBuffer(otherId).setValue('unsaved secondary');
  let comparison = captureDocumentComparison(session, id, otherId);
  let clearedBeforeDispose = false;
  const originalDispose = session.getBuffer(otherId).dispose;
  session.getBuffer(otherId).dispose = () => { clearedBeforeDispose = comparison === null; originalDispose(); };
  const unsubscribe = session.subscribeBeforeRemove((closingId) => {
    if (comparisonUsesDocument(comparison, closingId)) comparison = null;
  });
  assert.equal(await session.close(otherId, async () => 'cancel'), false);
  assert.equal(comparisonSourcesAvailable(session, comparison), true);
  assert.equal(clearedBeforeDispose, false);
  assert.equal(await session.close(otherId, async () => 'discard'), true);
  assert.equal(comparison, null);
  assert.equal(clearedBeforeDispose, true);
  unsubscribe();
});

test('switching the active tab does not change an open comparison snapshot', () => {
  const { session, id, otherId } = documents();
  const comparison = captureDocumentComparison(session, id, otherId);
  session.activate(otherId);
  assert.equal(comparisonSourcesAvailable(session, comparison), true);
  assert.equal(comparisonUsesDocument(comparison, 'unrelated'), false);
  session.remove(otherId);
  assert.equal(comparisonSourcesAvailable(session, comparison), false);
  assert.equal(comparison.modifiedText, 'other text');
});

test('read-only text sources remain comparable and formatting is captured without writing files', () => {
  let writes = 0;
  const { session, id, otherId } = documents();
  session.platform.saveDocument = async () => { writes += 1; };
  const entry = session.entries.get(id);
  entry.metadata.readOnly = true;
  entry.metadata.eol = 'CRLF';
  entry.buffer.setValue('first\nsecond');
  entry.metadata.eol = 'CRLF';
  const comparison = captureDocumentComparison(session, id, otherId);
  assert.equal(comparison.originalText, 'first\r\nsecond');
  assert.equal(writes, 0);
});

test('workspace disk snapshots remain available without document sources and are not closed with tabs', () => {
  const { session, id, otherId } = documents();
  const snapshot = Object.freeze({ kind: 'workspace', workspaceId: 'generated-root',
    originalId: null, modifiedId: null, originalText: 'disk left', modifiedText: 'disk right' });
  assert.equal(comparisonUsesDocument(snapshot, id), false);
  assert.equal(comparisonUsesDocument(snapshot, otherId), false);
  session.remove(otherId); session.remove(id);
  assert.equal(comparisonSourcesAvailable(session, snapshot), true);
  assert.equal(comparisonSourcesAvailable(null, snapshot), true);
  assert.equal(comparisonSourcesAvailable(null, null), false);
});
