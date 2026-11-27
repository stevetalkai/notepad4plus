import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { LARGE_TEXT_LENGTH } from './performance.js';
import { dismissLargeFileNotice, largeFileNoticeForPrimary } from './largeFileNotice.js';

const largeText = '文'.repeat(LARGE_TEXT_LENGTH + 1);

function observeBuffer(buffer) {
  let disposed = false;
  const originalDispose = buffer.dispose;
  buffer.isDisposed = () => disposed;
  buffer.getValueLength = () => buffer.getValue().length;
  buffer.getLineCount = () => buffer.getValue().split(/\r\n|\r|\n/).length;
  buffer.dispose = () => { disposed = true; originalDispose(); };
  return buffer;
}

function documents() {
  const result = setup();
  observeBuffer(result.buffer);
  const otherId = result.session.add({ id: 'other', name: 'other.txt', text: '' });
  const other = observeBuffer(result.session.getBuffer(otherId));
  result.session.activate(result.id);
  return { ...result, otherId, other };
}

function notice(session, dismissed = new Set(), suppressed = false) {
  return largeFileNoticeForPrimary(session, session.getSnapshot().activeId, dismissed, suppressed);
}

test('a large secondary does not show a primary notice, regardless of the last editor focus', () => {
  const { session, id, buffer, other } = documents();
  other.setValue(largeText);
  assert.equal(notice(session), null);
  buffer.setValue(largeText);
  assert.deepEqual(notice(session), { documentId: id, name: 'Untitled-1' });
  other.setValue('small again');
  assert.equal(notice(session).documentId, id);
});

test('dismissal affects only the displayed document and another large primary still shows a notice', () => {
  const { session, id, buffer, otherId, other } = documents();
  buffer.setValue(largeText);
  other.setValue(largeText);
  const original = new Set();
  const dismissed = dismissLargeFileNotice(original, notice(session).documentId);
  assert.equal(original.size, 0);
  assert.equal(notice(session, dismissed), null);
  session.activate(otherId);
  assert.equal(notice(session, dismissed).documentId, otherId);
  session.activate(id);
  assert.equal(notice(session, dismissed), null);
});

test('shrinking clears the visible notice and growing shows it again unless that document was dismissed', () => {
  const { session, id, buffer } = documents();
  buffer.setValue(largeText);
  assert.equal(notice(session).documentId, id);
  buffer.setValue('普通文档');
  assert.equal(notice(session), null);
  buffer.setValue(largeText);
  const dismissed = dismissLargeFileNotice(new Set(), notice(session).documentId);
  buffer.setValue('再次缩小');
  assert.equal(notice(session, dismissed), null);
  buffer.setValue(largeText);
  assert.equal(notice(session, dismissed), null);
  assert.equal(notice(session).documentId, id);
});

test('the persistent suppression flag hides every large primary and only a boolean true suppresses it', () => {
  const { session, buffer, otherId, other } = documents();
  buffer.setValue(largeText);
  other.setValue(largeText);
  assert.equal(notice(session, new Set(), true), null);
  session.activate(otherId);
  assert.equal(notice(session, new Set(), true), null);
  for (const invalid of [undefined, null, 'true', 'false', 1]) {
    assert.equal(notice(session, new Set(), invalid).documentId, otherId);
  }
});

test('closing removes the source and a newly opened document with the same name has its own notice', () => {
  const { session, id, buffer } = documents();
  buffer.setValue(largeText);
  const dismissed = dismissLargeFileNotice(new Set(), id);
  session.remove(id);
  assert.equal(notice(session, dismissed), null);
  const reopenedId = session.add({ id: 'reopened', name: 'Untitled-1', text: largeText });
  observeBuffer(session.getBuffer(reopenedId));
  assert.equal(notice(session, dismissed).documentId, reopenedId);
});

test('missing, disposed, stale primary and disposed sessions never leave a visible notice', () => {
  const { session, id, buffer, otherId } = documents();
  buffer.setValue(largeText);
  assert.equal(largeFileNoticeForPrimary(session, otherId, new Set(), false), null);
  assert.equal(largeFileNoticeForPrimary(session, 'missing', new Set(), false), null);
  buffer.dispose();
  assert.equal(notice(session), null);
  session.entries.delete(id);
  assert.equal(notice(session), null);
  session.disposed = true;
  assert.equal(notice(session), null);
});

test('dismissing a notice does not mutate document content, version, mode or other preferences', () => {
  const { session, id, buffer } = documents();
  buffer.setValue(largeText);
  buffer.performanceLarge = true;
  const version = buffer.getAlternativeVersionId();
  const snapshot = session.getSnapshot();
  const dismissed = dismissLargeFileNotice(new Set(), id);
  assert.equal(notice(session, dismissed), null);
  assert.equal(buffer.getValue(), largeText);
  assert.equal(buffer.getAlternativeVersionId(), version);
  assert.equal(buffer.performanceLarge, true);
  assert.equal(session.getSnapshot(), snapshot);
  assert.equal(dismissLargeFileNotice(dismissed, id), dismissed);
  assert.equal(dismissLargeFileNotice(dismissed, null), dismissed);
});

test('a fresh notice state shows the document again after a per-document dismissal', () => {
  const { session, id, buffer } = documents();
  buffer.setValue(largeText);
  assert.equal(notice(session, dismissLargeFileNotice(new Set(), id)), null);
  assert.equal(notice(session, new Set()).documentId, id);
});
