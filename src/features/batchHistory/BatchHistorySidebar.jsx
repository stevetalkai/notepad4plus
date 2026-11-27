import { ChevronDown, ChevronRight, History, Info, Replace, RefreshCw, Code, Eye } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { historyErrorCount, historyErrors } from './batchHistoryState.js';
import { historyDate, historyDuration, historyReportError, historyMode, historySummary, historyTitle } from './batchHistoryPresentation.js';
import { historyRestore } from './historyRestore.js';
import './batchHistory.css';

export function BatchHistorySidebar({ state, busy = false }) {
  const actions = state.store, Chevron = state.expanded ? ChevronDown : ChevronRight;
  const restore = !state.open && actions.restoreStatusFor(), RestoreStatus = historyRestore()?.Status;
  const isRestoreError = state.error === state.restoreError || state.error === state.restoreResult?.error;
  return <section className="batch-history-sidebar">
    <button type="button" className="folder-search-section-toggle" disabled={busy || state.blocked || state.restoring}
      aria-expanded={state.expanded} aria-controls="batch-history-list" onClick={() => actions.setExpanded(!state.expanded)}>
      <Chevron size={11} aria-hidden="true" /><History size={12} aria-hidden="true" /><span>{t('app.batch_run_history')}</span>
    </button>
    {restore && RestoreStatus && <article className="batch-history-row">
      <div className="batch-history-row-title"><History size={12} aria-hidden="true" />
        <strong title={historyTitle(restore.restoreRun)}>{historyTitle(restore.restoreRun)}</strong></div>
      <RestoreStatus state={restore} actions={actions} />
    </article>}
    {state.expanded && <div id="batch-history-list" className="batch-history-list">
      {state.loading && <p role="status">{t('app.workspace_loading')}</p>}
      {(state.error && !isRestoreError || state.warnings.length > 0) && <div className="batch-history-error" role="alert">
        {t('app.batch_history_load_failed')}<button type="button" disabled={busy || state.loading || state.blocked}
          aria-label={t('app.folder_tree_retry')} onClick={actions.load}><RefreshCw size={11} /></button></div>}
      {!state.loading && !state.runs.length && <p>{t('app.no_batch_runs_yet')}</p>}
      {state.runs.map(run => {
        const errors = historyErrors(run), errorCount = historyErrorCount(run);
        return <article key={run.id} className="batch-history-row">
          <div className="batch-history-row-title">{run.batch?.isPreview ? <Eye size={12} aria-hidden="true" /> : run.operationKind === 'batchScript'
            ? <Code size={12} aria-hidden="true" /> : <Replace size={12} aria-hidden="true" />}
            <strong title={historyTitle(run)}>{historyTitle(run)}</strong>
            {run.batch?.isPreview && <span className="batch-history-mode-badge">{t('app.dry_run_badge')}</span>}
            <button type="button" disabled={busy || state.blocked || state.restoring} aria-label={t('app.batch_history_details')}
              title={t('app.batch_history_details')} onClick={() => actions.openDetails(run.id)}><Info size={12} /></button></div>
          <p>{historySummary(run)}</p><div className="batch-history-row-meta"><time dateTime={new Date(run.createdAtMillis).toISOString()}>{historyDate(run)}</time>
            <span>{historyDuration(run)}</span>
            {run.batch && !run.batch.isPreview && <span>{historyMode(run)}</span>}
            {run.files.length > 0 && <span>{run.expiresAtMillis !== null && run.expiresAtMillis <= Date.now()
              ? t('app.batch_backup_expired') : t('app.batch_backup_restorable_files_placeholder', { count: run.restorableFiles })}</span>}</div>
          {run.batch && (run.batch.linesAdded > 0 || run.batch.linesDeleted > 0) && <div className="batch-history-lines">
            <span>+{run.batch.linesAdded}</span><span>−{run.batch.linesDeleted}</span></div>}
          {run.cancelled && <p>{t('app.workspace_replace_canceled')}</p>}
          {!run.finished && <p>{t('app.batch_history_incomplete')}</p>}
          {errors.slice(0, 3).map((error, index) => <p className="batch-history-error" key={index}>
            {error.name ? `${error.name} — ` : ''}{historyReportError(error)}</p>)}
          {errorCount > 3 && <p>{t('app.more_errors_count', { count: errorCount - 3 })}</p>}
        </article>;
      })}
      <p className="batch-history-retention">{t('app.batch_history_retention')}</p>
    </div>}
  </section>;
}
