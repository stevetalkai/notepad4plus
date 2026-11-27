import { t, errorMessage } from '../../i18n/zh-Hans.js';

export const workspaceNodeUtilityKinds = new Set(['copiedPath', 'copiedName', 'shown', 'copyFailed', 'revealFailed', 'collapseFailed']);

export function workspaceNodeUtilityNotice(status) {
  const error = status.kind === 'copyFailed' && status.error?.code === 'clipboardWrite'
    ? { ...status.error, code: 'workspaceNodeClipboardWrite' } : status.error;
  if (status.kind === 'copyFailed' || status.kind === 'revealFailed') return t(status.kind === 'copyFailed'
    ? 'app.workspace_copy_failed' : 'app.workspace_reveal_failed', { detail: errorMessage(error) });
  if (status.kind === 'collapseFailed') return errorMessage(status.error);
  if (status.kind === 'shown') return t(status.mode === 'parentOpened'
    ? 'app.workspace_reveal_parent_requested' : 'app.workspace_reveal_requested', { name: status.name });
  return t(status.kind === 'copiedPath' ? 'app.workspace_file_path_copied' : 'app.workspace_file_name_copied');
}
