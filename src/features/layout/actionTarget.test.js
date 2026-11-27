import test from 'node:test';
import assert from 'node:assert/strict';
import { capturedCommandTarget, resolveActionTarget, commandNeedsCapturedTarget } from './actionTarget.js';

const session = { activeId: 'main' };
const split = { resolveTarget: (id = 'secondary') => ({ documentId: id }) };

test('global palette actions do not require a document or an editor captured from the empty workspace', () => {
  for (const id of ['new', 'open', 'recent', 'reopen', 'quit', 'settings', 'about', 'snippets-settings', 'sidebar', 'zen-mode',
    'open-folder', 'close-workspace', 'refresh-workspace', 'workspace-file', 'quick-open', 'navigate-back', 'navigate-forward', 'activate-tab',
    'open-saved-workspace', 'workspace-records', 'toggle-workspace-favorite', 'clear-recent-workspaces',
    'workspace-show-node', 'workspace-copy-path', 'workspace-copy-name', 'workspace-collapse-directory']) {
    assert.equal(commandNeedsCapturedTarget(id), false, id);
  }
  for (const id of ['save', 'close', 'paste', 'history', 'file-info', 'toggle-bookmark']) assert.equal(commandNeedsCapturedTarget(id), true, id);
});

test('saving and text commands keep secondary focus while close, pin and history address the primary tab', () => {
  for (const id of ['save', 'save-as', 'find', 'undo', 'paste', 'duplicate-line']) {
    assert.equal(resolveActionTarget(session, split, id).documentId, 'secondary');
  }
  for (const id of ['close', 'pin', 'close-tabs', 'history', 'file-info', 'compare-disk', 'compare-saved', 'compare-clipboard', 'split-open']) {
    assert.equal(resolveActionTarget(session, split, id).documentId, 'main');
  }
});

test('an explicit tag or status target takes priority over both primary and secondary focus', () => {
  for (const id of ['save', 'close', 'pin', 'history', 'split-open', 'line-ending']) {
    assert.equal(resolveActionTarget(session, split, id, 'clicked-tab').documentId, 'clicked-tab');
  }
});

test('choosing a palette action retains its original primary or focused target after focus changes', () => {
  const primary = { documentId: 'original-main', model: {} };
  const focused = { documentId: 'original-secondary', model: {} };
  assert.equal(capturedCommandTarget('close', primary, focused), primary);
  assert.equal(capturedCommandTarget('history', primary, focused), primary);
  assert.equal(capturedCommandTarget('file-info', primary, focused), primary);
  assert.equal(capturedCommandTarget('compare-saved', primary, focused), primary);
  assert.equal(capturedCommandTarget('compare-clipboard', primary, focused), primary);
  assert.equal(capturedCommandTarget('save', primary, focused), focused);
  assert.equal(capturedCommandTarget('duplicate-line', primary, focused), focused);
});
