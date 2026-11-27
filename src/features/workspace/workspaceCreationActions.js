import { t, errorMessage } from '../../i18n/zh-Hans.js';

// Disk creation and document opening are separate results. A file remains on
// disk even if its new editor cannot be opened or the tree cannot be refreshed.
export async function handleWorkspaceCreationAction({ id, options, workspaceFiles, comparison, split, show }) {
  if (!['workspace-create-file', 'workspace-duplicate-file'].includes(id)) return false;
  const creating = id === 'workspace-create-file';
  let result;
  try {
    result = creating ? await workspaceFiles.controller.create(options.directoryId)
      : await workspaceFiles.controller.duplicate(options.nodeId);
  } catch (error) {
    workspaceFiles.failed(creating ? 'createFailed' : 'duplicateFailed', error);
    return true;
  }
  if (!result || result.stale) return true;
  if (result.opened) { comparison.close(); split.focus('primary'); }
  if (result.errors.length) await show({ type: 'error', message: result.errors.map(errorMessage).join('\n\n') });
  if (result.refreshErrors.length) await show({ type: 'error',
    message: `${t('app.refresh_file_tree')}\n\n${result.refreshErrors.map(errorMessage).join('\n\n')}` });
  return true;
}
