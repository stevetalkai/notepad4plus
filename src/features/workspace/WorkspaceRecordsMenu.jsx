import { Clock3, Star } from 'lucide-react';
import { Popover } from '../../components/Popover.jsx';
import { t } from '../../i18n/zh-Hans.js';
import { WorkspaceRecordList } from './WorkspaceRecordList.jsx';

export function WorkspaceRecordsMenu({ workspace, onAction, busy }) {
  if (!workspace.records.recent.length && !workspace.records.favorites.length && !workspace.recordsWarning) return null;
  const Icon = workspace.records.favorites.length ? Star : Clock3;
  return <Popover className="workspace-records-menu" disabled={busy || workspace.recordsBusy}
    label={<span title={t('app.workspace_favorites_and_recents')}><Icon size={12} aria-label={t('app.workspace_favorites_and_recents')} /></span>}>
    {(close) => <WorkspaceRecordList records={workspace.records} warning={workspace.recordsWarning}
      busy={busy || workspace.recordsBusy} onDismiss={close}
      onOpen={(recordId) => { close(); onAction('open-saved-workspace', undefined, { recordId }); }}
      onClear={() => { close(); onAction('clear-recent-workspaces'); }} />}
  </Popover>;
}
