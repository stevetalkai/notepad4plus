import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptComputationFileBlocked, isScriptComputationAction } from './scriptComputationGuards.js';

test('only the extension owning the save barrier exempts it from ordinary computation', () => {
  const writer = { executing: true, applying: false }, history = { restoring: false };
  const owned = Promise.resolve(), session = { fileRenamePending: owned };
  const extension = { get blocksScriptComputation() { return writer.applying; },
    ownsFileOperation: pending => writer.executing && pending === owned };
  const context = { session, extensions: [extension], batchHistory: { store: { getSnapshot: () => history } } };
  assert.equal(scriptComputationFileBlocked(context), false);
  session.fileRenamePending = Promise.resolve();
  assert.equal(scriptComputationFileBlocked(context), true);
  session.fileRenamePending = owned; writer.applying = true;
  assert.equal(scriptComputationFileBlocked(context), true);
  writer.applying = false; history.restoring = true;
  assert.equal(scriptComputationFileBlocked(context), true);
  history.restoring = false; writer.executing = false;
  assert.equal(scriptComputationFileBlocked(context), true);
  assert.equal(scriptComputationFileBlocked({ session: { fileRenamePending: null } }), false);
  assert.equal(scriptComputationFileBlocked({ session: { fileRenamePending: owned } }), true);
});

test('the exception permits only script calculation and its entry points', () => {
  for (const id of ['scripts', 'script-list', 'script-selection', 'script-slot-1', 'script-menu:1:id']) {
    assert.equal(isScriptComputationAction(id), true, id);
  }
  for (const id of ['save', 'cut', 'paste', 'workspace-rename', 'workspace-trash', 'new']) {
    assert.equal(isScriptComputationAction(id), false, id);
  }
});
