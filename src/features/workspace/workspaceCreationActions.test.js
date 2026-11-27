import test from 'node:test';
import assert from 'node:assert/strict';
import { handleWorkspaceCreationAction } from './workspaceCreationActions.js';
import { t } from '../../i18n/zh-Hans.js';

function fixture(result) {
  const calls = [];
  const context = { id: 'workspace-create-file', options: {},
    workspaceFiles: { controller: {
      create: async id => { calls.push(['create', id]); return result; },
      duplicate: async id => { calls.push(['duplicate', id]); return result; },
    }, failed: (kind, error) => calls.push(['failed', kind, error]) },
    comparison: { close: () => calls.push(['close-comparison']) },
    split: { focus: role => calls.push(['focus', role]) },
    show: async dialog => calls.push(['dialog', dialog]) };
  return { context, calls };
}
const complete = { opened: false, stale: false, errors: [], refreshErrors: [] };

test('creating in a child directory opens its returned document while duplicating preserves the current comparison and focus', async () => {
  const { context, calls } = fixture({ ...complete, opened: true });
  context.options.directoryId = 'child';
  assert.equal(await handleWorkspaceCreationAction(context), true);
  assert.deepEqual(calls, [['create', 'child'], ['close-comparison'], ['focus', 'primary']]);
  const copy = fixture(complete); copy.context.id = 'workspace-duplicate-file'; copy.context.options.nodeId = 'leaf';
  await handleWorkspaceCreationAction(copy.context);
  assert.deepEqual(copy.calls, [['duplicate', 'leaf']]);
});

test('disk failure reports the original action in the status and never opens a confirmation dialog', async () => {
  for (const [id, method, kind] of [['workspace-create-file', 'create', 'createFailed'], ['workspace-duplicate-file', 'duplicate', 'duplicateFailed']]) {
    const error = { code: 'workspaceCreationIncomplete', detail: 'copy source changed' };
    const { context, calls } = fixture(null); context.id = id;
    context.workspaceFiles.controller[method] = async () => { throw error; };
    assert.equal(await handleWorkspaceCreationAction(context), true);
    assert.deepEqual(calls, [['failed', kind, error]]);
  }
});

test('opening and refresh failures keep the successful disk operation distinct', async () => {
  const { context, calls } = fixture({ ...complete, opened: true,
    errors: [{ code: 'tabLimit' }], refreshErrors: [{ code: 'workspaceChanged' }] });
  await handleWorkspaceCreationAction(context);
  assert.deepEqual(calls.slice(0, 3), [['create', undefined], ['close-comparison'], ['focus', 'primary']]);
  const dialogs = calls.filter(([type]) => type === 'dialog').map(([, dialog]) => dialog);
  assert.equal(dialogs.length, 2);
  assert.ok(dialogs[1].message.startsWith(`${t('app.refresh_file_tree')}\n\n`));
  assert.equal(calls.some(([type]) => type === 'failed'), false);
});

test('cancelled or stale creation never changes the current comparison, editor focus or visible errors', async () => {
  for (const result of [null, { ...complete, opened: true, stale: true,
    errors: [{ code: 'tabLimit' }], refreshErrors: [{ code: 'workspaceChanged' }] }]) {
    const { context, calls } = fixture(result);
    await handleWorkspaceCreationAction(context);
    assert.deepEqual(calls, [['create', undefined]]);
  }
});

test('other workspace actions remain owned by their existing handlers', async () => {
  const { context, calls } = fixture(null); context.id = 'workspace-file';
  assert.equal(await handleWorkspaceCreationAction(context), false);
  assert.deepEqual(calls, []);
});
