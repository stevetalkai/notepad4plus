import test from 'node:test';
import assert from 'node:assert/strict';
import { handleWorkspaceTrashAction } from './workspaceTrashActions.js';

const complete = { stale: false, trashed: true, confirmed: true, errors: [], refreshErrors: [] };
function fixture(result = complete) {
  const calls = [], target = { root: { id: 'opaque-root' }, node: { id: 'opaque-node' }, treeGeneration: 9 };
  const flushBeforeRelease = async () => calls.push(['flush']);
  const context = { id: 'workspace-trash', options: { nodeId: 'opaque-node', target }, flushBeforeRelease,
    workspaceFiles: { trashController: { trash: async (...args) => { calls.push(['trash', ...args]); return result; } },
      failed: (...args) => calls.push(['failed', ...args]), trashWarning: value => calls.push(['warning', value]) } };
  return { context, calls, target, flushBeforeRelease };
}

test('trash passes the captured tree node and close-time persistence without prompting, opening or changing comparison', async () => {
  const { context, calls, target, flushBeforeRelease } = fixture();
  assert.equal(await handleWorkspaceTrashAction(context), true);
  assert.deepEqual(calls, [['trash', 'opaque-node', { target, flushBeforeRelease }]]);
});

test('dirty, pinned and still-open rejections remain instructions for the captured workspace', async () => {
  for (const code of ['workspaceTrashDirty', 'workspaceTrashPinned', 'workspaceTrashOpenDocuments']) {
    const { context, calls, target } = fixture(), error = { code, detail: 'original.txt' };
    context.workspaceFiles.trashController.trash = async () => { throw error; };
    await handleWorkspaceTrashAction(context);
    assert.deepEqual(calls, [['failed', 'trashFailed', error, target.root]]);
  }
});

test('system trash failure reports failure after the controller owns its prior closes', async () => {
  const { context, calls, target } = fixture(), error = { code: 'workspaceTrashUnsupported' };
  context.workspaceFiles.trashController.trash = async () => { throw error; };
  await handleWorkspaceTrashAction(context);
  assert.deepEqual(calls, [['failed', 'trashFailed', error, target.root]]);
});

test('committed trash with failed refresh stays a success plus warning', async () => {
  const result = { ...complete, entry: { name: 'folder' }, refreshErrors: [{ code: 'io' }] };
  const { context, calls } = fixture(result);
  await handleWorkspaceTrashAction(context);
  assert.deepEqual(calls.at(-1), ['warning', result]);
  assert.equal(calls.some(([kind]) => kind === 'failed'), false);
});

test('unconfirmed system result is delegated as a warning without a success notification', async () => {
  const result = { ...complete, trashed: false, confirmed: false, errors: [{ code: 'workspaceTrashIncomplete' }] };
  const { context, calls } = fixture(result);
  await handleWorkspaceTrashAction(context);
  assert.deepEqual(calls.at(-1), ['warning', result]);
});

test('canceled and stale responses do not replace the current workspace message', async () => {
  for (const result of [null, { ...complete, stale: true, errors: [{ code: 'io' }] }]) {
    const { context, calls } = fixture(result);
    await handleWorkspaceTrashAction(context);
    assert.equal(calls.length, 1);
  }
});

test('other file actions retain their existing handlers', async () => {
  const { context, calls } = fixture(); context.id = 'workspace-rename';
  assert.equal(await handleWorkspaceTrashAction(context), false);
  assert.deepEqual(calls, []);
});
