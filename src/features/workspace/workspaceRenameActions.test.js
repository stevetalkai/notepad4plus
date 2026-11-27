import test from 'node:test';
import assert from 'node:assert/strict';
import { handleWorkspaceRenameAction } from './workspaceRenameActions.js';

function fixture(result) {
  const calls = [], target = { node: { id: 'opaque-node' }, root: { id: 'root-opaque' } };
  const context = { id: 'workspace-rename', options: { nodeId: 'opaque-node', newName: 'edited.json', target },
    workspaceFiles: { renameController: { rename: async (...args) => { calls.push(['rename', ...args]); return result; } },
      failed: (...args) => calls.push(['failed', ...args]), renameWarning: value => calls.push(['warning', value]) } };
  return { context, calls, target };
}
const complete = { stale: false, errors: [], refreshErrors: [] };

test('inline rename keeps the captured node and does not request an editor, tab activation or confirmation', async () => {
  const { context, calls, target } = fixture(complete);
  assert.equal(await handleWorkspaceRenameAction(context), true);
  assert.deepEqual(calls, [['rename', 'opaque-node', 'edited.json', { target }]]);
});

test('rename failure reports its action in the status', async () => {
  const { context, calls, target } = fixture(null), error = { code: 'readOnly' };
  context.workspaceFiles.renameController.rename = async () => { throw error; };
  assert.equal(await handleWorkspaceRenameAction(context), true);
  assert.deepEqual(calls, [['failed', 'renameFailed', error, target.root]]);
});

test('a committed rename and a subsequent refresh warning remain distinct', async () => {
  const result = { ...complete, refreshErrors: [{ code: 'io' }], oldName: 'A.txt', entry: { name: 'A.json' } };
  const { context, calls } = fixture(result);
  await handleWorkspaceRenameAction(context);
  assert.equal(calls.at(-1)[0], 'warning');
  assert.equal(calls.at(-1)[1], result);
  assert.equal(calls.some(([kind]) => kind === 'failed'), false);
});

test('a stale rename response does not replace the current root status', async () => {
  for (const result of [null, { ...complete, stale: true, errors: [{ code: 'documentChanged' }] }]) {
    const { context, calls } = fixture(result);
    await handleWorkspaceRenameAction(context);
    assert.equal(calls.length, 1);
  }
});

test('other actions are left to their own handlers', async () => {
  const { context, calls } = fixture(null); context.id = 'workspace-duplicate-file';
  assert.equal(await handleWorkspaceRenameAction(context), false);
  assert.deepEqual(calls, []);
});
