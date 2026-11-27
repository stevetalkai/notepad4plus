import test from 'node:test';
import assert from 'node:assert/strict';
import { handleWorkspaceNodeUtilityAction } from './workspaceNodeUtilityActions.js';
import { workspaceNodeUtilityNotice } from './workspaceNodeUtilityNotice.js';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { setLocale } from '../../i18n/localeStore.js';

function fixture(id, result = { stale: false }) {
  const calls = [], target = { root: { id: 'root' }, node: { id: 'file' }, treeGeneration: 1 };
  const controller = Object.fromEntries(['readText', 'show', 'collapse'].map(method => [method,
    async (...args) => { calls.push([method, ...args]); return result; }]));
  return { calls, target, context: { id, options: { nodeId: 'file', target }, workspaceFiles: {
    utilityController: controller, clearStatus: () => calls.push(['clear']), failed: (...args) => calls.push(['failed', ...args]),
  } } };
}

for (const [id, method, kind] of [['workspace-copy-path', 'readText', 'path'], ['workspace-copy-name', 'readText', 'name'],
  ['workspace-show-node', 'show'], ['workspace-collapse-directory', 'collapse']]) {
  test(`${id} uses the captured tree target without a document, focus, comparison or confirmation dependency`, async () => {
    const { context, calls, target } = fixture(id);
    assert.equal(await handleWorkspaceNodeUtilityAction(context), true);
    assert.deepEqual(calls[0], [method, 'file', ...(kind ? [kind] : []), { target }]);
    assert.equal(calls.length, method === 'collapse' ? 2 : 1);
  });
  test(`${id} reports failure only for its captured workspace`, async () => {
    const { context, calls, target } = fixture(id), error = { code: 'workspaceChanged' };
    context.workspaceFiles.utilityController[method] = async () => { throw error; };
    await handleWorkspaceNodeUtilityAction(context);
    assert.deepEqual(calls, [['failed', method === 'show' ? 'revealFailed' : method === 'collapse' ? 'collapseFailed' : 'copyFailed', error, target.root]]);
  });
}

test('an old or dismissed collapse result cannot clear the new root status', async () => {
  for (const result of [null, { stale: true }]) {
    const { context, calls } = fixture('workspace-collapse-directory', result);
    await handleWorkspaceNodeUtilityAction(context);
    assert.equal(calls.length, 1);
  }
});

test('unrelated workspace actions retain their existing handlers', async () => {
  const { context, calls } = fixture('workspace-file');
  assert.equal(await handleWorkspaceNodeUtilityAction(context), false);
  assert.deepEqual(calls, []);
});

setLocale('zh-Hans');
test('system display requests and parent-directory requests have different truthful messages', () => {
  const selected = workspaceNodeUtilityNotice({ kind: 'shown', mode: 'selectionRequested', name: '文件.txt' });
  const parent = workspaceNodeUtilityNotice({ kind: 'shown', mode: 'parentOpened', name: '文件.txt' });
  assert.equal(selected, t('app.workspace_reveal_requested', { name: '文件.txt' }));
  assert.equal(parent, t('app.workspace_reveal_parent_requested', { name: '文件.txt' }));
  assert.ok(selected.includes('已请求')); assert.ok(parent.includes('未请求选中'));
});

test('copy and system failures do not claim that data was copied or the item was shown', () => {
  for (const [kind, code, key] of [['copyFailed', 'workspaceNodeTextEncoding', 'app.workspace_copy_failed'],
    ['revealFailed', 'workspaceRevealUnavailable', 'app.workspace_reveal_failed']]) {
    const error = { code };
    assert.equal(workspaceNodeUtilityNotice({ kind, error }), t(key, { detail: errorMessage(error) }));
  }
  assert.equal(workspaceNodeUtilityNotice({ kind: 'collapseFailed', error: { code: 'workspaceChanged' } }),
    errorMessage({ code: 'workspaceChanged' }));
});

test('copy notices distinguish path and filename', () => {
  assert.equal(workspaceNodeUtilityNotice({ kind: 'copiedPath' }), t('app.workspace_file_path_copied'));
  assert.equal(workspaceNodeUtilityNotice({ kind: 'copiedName' }), t('app.workspace_file_name_copied'));
});

test('tree clipboard failure does not describe a cut operation and keeps its cause once', () => {
  const message = workspaceNodeUtilityNotice({ kind: 'copyFailed', error: { code: 'clipboardWrite', detail: 'system-test-cause' } });
  assert.equal(message.includes('剪切'), false);
  assert.equal(message.split('system-test-cause').length - 1, 1);
  assert.equal(message.split('复制未完成').length - 1, 1);
});
