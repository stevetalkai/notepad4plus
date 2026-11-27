import { useEffect, useRef } from 'react';
import { X, LoaderCircle } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { BatchHistoryComparison } from './BatchHistoryComparison.jsx';
import { useDialogDrag } from '../dialogs/useDialogDrag.js';
import { BatchHistoryFileList } from './BatchHistoryFileList.jsx';
import { BatchHistoryReports } from './BatchHistoryReports.jsx';
import { historyRestore } from './historyRestore.js';
import { badgedLabel, guardAllows } from '../../extensions.js';
import { historyErrorCount, historyErrors, restorableHistory } from './batchHistoryState.js';
import { historyDate, historyError, historyReportError, historyMode, historySummary, historyTitle } from './batchHistoryPresentation.js';
import './batchHistory.css';

export function BatchHistoryDetails({ state, actions, appearance }) {
  return state.open && state.selected ? <OpenHistory state={state} actions={actions} appearance={appearance} /> : null;
}

function OpenHistory({ state, actions, appearance }) {
  const ref = useRef(null), drag = useDialogDrag(ref), run = state.selected;
  const preview = state.comparison, errors = historyErrors(run), errorCount = historyErrorCount(run);
  const expired = run.expiresAtMillis !== null && run.expiresAtMillis <= Date.now();
  const restore = actions.restoreStatusFor(run.id), RestoreStatus = historyRestore()?.Status;
  const isRestoreError = state.error === state.restoreError || state.error === state.restoreResult?.error;
  const files = run.batch?.isPreview ? [] : run.files.filter(file => ['written', 'uncertain', 'restoring', 'restored', 'restoreFailed', 'restoreUncertain'].includes(file.state));
  useEffect(() => {
    const dialog = ref.current; dialog.showModal(); dialog.querySelector('[data-default-focus]')?.focus();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className={`app-dialog batch-history-details${preview ? ' comparing' : ''}`}
    aria-modal="true" aria-labelledby="batch-history-details-title" onCancel={event => { event.preventDefault(); actions.closeDetails(); }}>
    <header {...drag}><div><h2 id="batch-history-details-title">{historyTitle(run)}</h2>
      <p>{historyDate(run)}{historyMode(run) && ` · ${historyMode(run)}`}</p></div>
      {preview && <div className="batch-history-focus-buttons">{[['list', 'app.batch_history_modified_files'], ['diff', 'app.batch_history_diff_button']].map(([focus, key]) =>
        <button key={focus} type="button" aria-pressed={state.comparisonFocus === focus}
          onClick={() => actions.setComparisonFocus(focus)}>{t(key)}</button>)}</div>}
      <button type="button" onClick={actions.closeDetails} aria-label={t('app.dismiss_dialog')}><X size={15} /></button></header>
    <div className={`batch-history-details-body focus-${state.comparisonFocus}`}><div className="batch-history-file-panel">
      <BatchHistoryReports state={state} actions={actions} />
      <h3>{t('app.batch_history_modified_files')}</h3>
      {files.length ? <BatchHistoryFileList files={files} actions={actions} busy={state.restoring || state.comparing}
        selected={preview?.fileId} expired={expired} compact={!!preview && state.comparisonFocus === 'diff'} /> : <p>{t('app.batch_history_no_modified_files')}</p>}
    </div>
      {preview && <BatchHistoryComparison comparison={preview} actions={actions} />}
    </div>
    {state.comparing && <div className="batch-history-status" role="status"><LoaderCircle size={12}
      className="workspace-spinning" />{t('app.workspace_loading')}</div>}
    {state.error && !isRestoreError && <p className="batch-history-error" role="alert">{historyError(state.error)}</p>}
    {restore && RestoreStatus && <RestoreStatus state={restore} actions={actions} />}
    {errors.length > 0 && <div className="batch-history-detail-errors">{errors.slice(0, 3).map((error, index) =>
      <p key={index}>{error.name ? `${error.name} — ` : ''}{historyReportError(error)}</p>)}
      {errorCount > 3 && <p>{t('app.more_errors_count', { count: errorCount - 3 })}</p>}</div>}
    <footer><div><span>{historySummary(run)}</span>{files.length > 0 && <small>{expired ? t('app.batch_backup_expired') :
      t('app.batch_backup_restorable_files_placeholder', { count: run.restorableFiles })}</small>}</div>
      <button data-default-focus type="button" onClick={actions.closeDetails}>{t('app.cancel')}</button>
      {actions.canRestore() && <button type="button" className="primary-button"
        disabled={!restorableHistory(run) || state.restoring || state.comparing}
        onClick={() => guardAllows(historyRestore()) && actions.restore()}>
        {badgedLabel(historyRestore(), t('app.batch_history_restore_run'))}</button>}
    </footer>
  </dialog>;
}
