import { t, errorMessage } from '../../i18n/zh-Hans.js';

const refusals = {
  workspaceTrashDirty: 'app.save_or_close_before_moving_to_trash_placeholder',
  workspaceTrashPinned: 'app.unpin_and_close_before_moving_to_trash_placeholder',
  workspaceTrashOpenDocuments: 'app.close_related_tabs_before_moving_to_trash',
};

// main's dirty/pinned instructions stand alone; only a system operation error
// uses the "delete failed" status. The operation always means system trash.
export function workspaceTrashNotice(status) {
  if (status.kind === 'trashFailed') {
    const key = refusals[status.error?.code];
    return key ? t(key, { name: status.error.detail })
      : t('app.delete_failed_placeholder', { detail: errorMessage(status.error) });
  }
  if (status.confirmed === false || status.trashed === false) return errorMessage(status.warning);
  const message = t('app.moved_to_trash_placeholder', { name: status.name });
  if (!status.warning) return message;
  return `${message} · ${status.refreshWarning ? `${t('app.refresh_file_tree')}: ` : ''}${errorMessage(status.warning)}`;
}
