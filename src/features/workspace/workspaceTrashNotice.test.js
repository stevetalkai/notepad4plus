import test from 'node:test';
import assert from 'node:assert/strict';
import { setLocale } from '../../i18n/localeStore.js';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { workspaceTrashNotice } from './workspaceTrashNotice.js';

setLocale('zh-Hans');
test('dirty and pinned instructions use the document title and main wording without a system-error prefix', () => {
  for (const [code, key] of [
    ['workspaceTrashDirty', 'app.save_or_close_before_moving_to_trash_placeholder'],
    ['workspaceTrashPinned', 'app.unpin_and_close_before_moving_to_trash_placeholder'],
  ]) {
    const message = workspaceTrashNotice({ kind: 'trashFailed', error: { code, detail: '正文.md' } });
    assert.equal(message, t(key, { name: '正文.md' }));
    assert.ok(message.includes('正文.md'));
    assert.equal(message.includes('删除失败'), false);
  }
});

test('close refusal and a real system failure have distinct messages', () => {
  assert.equal(workspaceTrashNotice({ kind: 'trashFailed', error: { code: 'workspaceTrashOpenDocuments' } }),
    t('app.close_related_tabs_before_moving_to_trash'));
  const error = { code: 'io', detail: '权限不足' };
  assert.equal(workspaceTrashNotice({ kind: 'trashFailed', error }),
    t('app.delete_failed_placeholder', { detail: errorMessage(error) }));
});

test('unconfirmed trash shows only its warning while a confirmed move keeps its actual item name', () => {
  const warning = { code: 'workspaceTrashIncomplete', detail: 'object identity changed' };
  assert.equal(workspaceTrashNotice({ kind: 'trashed', name: 'folder', confirmed: false, warning }), errorMessage(warning));
  assert.equal(workspaceTrashNotice({ kind: 'trashed', name: 'folder', trashed: false, warning }), errorMessage(warning));
  assert.equal(workspaceTrashNotice({ kind: 'trashed', name: 'folder', confirmed: true, trashed: true }),
    t('app.moved_to_trash_placeholder', { name: 'folder' }));
});

test('a refresh failure does not describe an already trashed item as an unsuccessful deletion', () => {
  const warning = { code: 'io', detail: '刷新失败' };
  const message = workspaceTrashNotice({ kind: 'trashed', name: 'folder', warning, refreshWarning: true });
  assert.ok(message.startsWith(t('app.moved_to_trash_placeholder', { name: 'folder' })));
  assert.ok(message.includes(t('app.refresh_file_tree')));
  assert.equal(message.includes(t('app.delete_failed_placeholder', { detail: '' })), false);
});
