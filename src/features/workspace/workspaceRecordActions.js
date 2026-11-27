import { t } from '../../i18n/zh-Hans.js';

export async function clearRecentWorkspaceRecords(workspace, show) {
  const ids = workspace.getSnapshot().records.recent.map((record) => record.id);
  if (!ids.length) return false;
  const answer = await show({ type: 'confirm', title: t('app.clear_recent_workspaces_confirm_title'),
    message: t('app.clear_recent_workspaces_confirm_message', { count: ids.length }), approveLabel: t('app.clear') });
  if (answer !== 'ok') return false;
  const current = workspace.getSnapshot().records.recent.map((record) => record.id);
  if (JSON.stringify(current) !== JSON.stringify(ids)) throw { code: 'workspaceRecordsChanged' };
  await workspace.clearRecent();
  return true;
}

export async function handleWorkspaceRecordAction({ id, options, workspace, show, update, beforeChange = async () => {} }) {
  if (id === 'toggle-workspace-favorite') await workspace.toggleFavorite();
  else if (id === 'clear-recent-workspaces') await clearRecentWorkspaceRecords(workspace, show);
  else if (id === 'open-saved-workspace') {
    await beforeChange();
    if (await workspace.openSaved(options.recordId)) update({ sidebar: true });
  } else if (id === 'workspace-records') {
    // A failed refresh leaves cached records and its warning in the store.
    await workspace.loadRecords().catch(() => {});
    const answer = await show({ type: 'workspace-records', workspace });
    if (answer === 'clear') await clearRecentWorkspaceRecords(workspace, show);
    else if (answer?.recordId) {
      await beforeChange();
      if (await workspace.openSaved(answer.recordId)) update({ sidebar: true });
    }
  } else return false;
  return true;
}
