import { useEffect, useRef, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { WorkspaceRecordList } from './WorkspaceRecordList.jsx';
import './workspaceRecords.css';

export function WorkspaceRecordsDialog({ dialog, finish }) {
  const ref = useRef(null);
  const state = useSyncExternalStore(dialog.workspace.subscribe, dialog.workspace.getSnapshot, dialog.workspace.getSnapshot);
  useEffect(() => { ref.current.showModal(); ref.current.querySelector('[data-default-focus]')?.focus(); }, []);
  return <dialog ref={ref} className="app-dialog workspace-records-dialog" aria-labelledby="workspace-records-title"
    onCancel={(event) => { event.preventDefault(); finish('cancel'); }}>
    <div className="dialog-heading"><h2 id="workspace-records-title">{t('app.workspace_favorites_and_recents')}</h2>
      <button aria-label={t('app.dismiss_dialog')} onClick={() => finish('cancel')}><X size={16} /></button></div>
    <WorkspaceRecordList records={state.records} warning={state.recordsWarning} busy={state.recordsBusy}
      onOpen={(recordId) => finish({ recordId })} onClear={() => finish('clear')} />
    <div className="dialog-actions"><button data-default-focus onClick={() => finish('cancel')}>{t('app.cancel')}</button></div>
  </dialog>;
}
