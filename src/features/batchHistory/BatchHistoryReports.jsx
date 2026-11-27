import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, LoaderCircle } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { batchStatusKey } from './batchStatuses.js';
import { historyError, historyReportError, historyReportRestored } from './batchHistoryPresentation.js';

const rowHeight = 38;
export function BatchHistoryReports({ state, actions }) {
  const run = state.selected;
  if (!run.batch) return null;
  return <section className="batch-history-report-section">
    <h3>{t('app.batch_history_reports')}</h3>
    <p>{t('app.batch_history_processed_placeholder', { processed: run.batch.processedFiles, total: run.batch.summary.totalFiles })}</p>
    {!run.batchReportAvailable ? <p>{t('app.batch_history_reports_unavailable')}</p> : <ReportRows state={state} actions={actions} />}
  </section>;
}

function ReportRows({ state, actions }) {
  const host = useRef(null), details = useRef(null), rows = state.reports;
  const [viewport, setViewport] = useState({ top: 0, height: 180 }), [extra, setExtra] = useState(0);
  const selected = useMemo(() => rows.findIndex(row => row.id === state.expandedReportId), [rows, state.expandedReportId]);
  useLayoutEffect(() => {
    const node = host.current, ResizeObserver = node.ownerDocument.defaultView.ResizeObserver;
    const measure = () => setViewport({ top: node.scrollTop, height: node.clientHeight });
    const observer = ResizeObserver ? new ResizeObserver(measure) : null;
    measure(); observer?.observe(node); return () => observer?.disconnect();
  }, []);
  useLayoutEffect(() => {
    const node = details.current;
    if (!node) { setExtra(0); return; }
    const ResizeObserver = node.ownerDocument.defaultView.ResizeObserver, measure = () => setExtra(node.offsetHeight);
    const observer = ResizeObserver ? new ResizeObserver(measure) : null;
    measure(); observer?.observe(node); return () => observer?.disconnect();
  }, [selected, rows]);
  useLayoutEffect(() => { host.current.scrollTop = 0; setViewport(value => ({ ...value, top: 0 })); }, [state.selected.id]);
  const height = selected >= 0 ? extra : 0, detailTop = (selected + 1) * rowHeight;
  const indexAt = position => !height || position < detailTop ? Math.floor(position / rowHeight)
    : position < detailTop + height ? selected : Math.floor((position - height) / rowHeight);
  const first = Math.max(0, indexAt(viewport.top) - 3), end = Math.min(rows.length, indexAt(viewport.top + viewport.height) + 4);
  return <div className="batch-history-report-scroll" ref={host} onScroll={event =>
    setViewport({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}>
    <div className="batch-history-report-space" style={{ height: rows.length * rowHeight + height }}>
      {rows.slice(first, end).map((row, index) => <button key={row.id} type="button" className="batch-history-report-row"
        style={{ top: (first + index) * rowHeight + (first + index > selected && selected >= 0 ? height : 0) }}
        aria-expanded={row.id === state.expandedReportId} title={row.relativePath} onClick={() => actions.toggleReport(row.id)}>
        <ChevronDown size={11} /><strong>{row.fileName}</strong><span>{t(batchStatusKey(row.status))}
          {historyReportRestored(row, state.selected) && <small className="batch-history-restored-label">{t('app.batch_history_restored')}</small>}</span></button>)}
      {selected >= 0 && <div className="batch-history-report-detail" ref={details} style={{ top: detailTop }}>
        <ReportDetails row={rows[selected]} state={state} actions={actions} /></div>}
    </div>
    {state.reportError && <p className="batch-history-error" role="alert">{historyError(state.reportError)}</p>}
    {(state.reportHasMore || state.reportError) && <button className="batch-history-report-more" type="button"
      disabled={state.reportLoading || state.restoring} onClick={actions.loadMoreReports}>{t('app.folder_tree_load_more')}</button>}
    {state.reportLoading && <p role="status"><LoaderCircle size={12} className="workspace-spinning" />{t('app.workspace_loading')}</p>}
  </div>;
}

function ReportDetails({ row, state, actions }) {
  const backup = !state.selected.batch.isPreview && row.backupFileId !== null && state.selected.files.some(file =>
    file.id === row.backupFileId && ['written', 'uncertain', 'restoring', 'restored', 'restoreFailed', 'restoreUncertain'].includes(file.state));
  return <article><code>{row.relativePath}</code>
    {historyReportRestored(row, state.selected) && <p className="batch-history-restored-label">{t('app.batch_history_restored')}</p>}
    {row.summary && <div className="batch-history-report-summary"><strong>{row.summary.title}</strong>
      {row.summary.detail && <p>{row.summary.detail}</p>}</div>}
    {row.error && <p className="batch-history-error">{historyReportError(row.error)}</p>}
    {!!row.diagnostics.length && <div className="batch-history-report-diagnostics">
      <strong>{t('app.batch_diagnostics_placeholder', { count: row.diagnostics.length })}</strong>
      {row.diagnostics.map((diagnostic, index) => <div key={`${diagnostic.id}-${index}`}>
        <span>{t(`app.${diagnostic.severity}`)}</span><code>{t('app.line_placeholder_col_placeholder', {
          line: diagnostic.line, start: diagnostic.startColumn, end: diagnostic.endColumn })}</code>
        <strong>{diagnostic.message}</strong>{diagnostic.excerpt && <pre>{diagnostic.excerpt}</pre>}</div>)}
    </div>}
    {backup && <button type="button" disabled={state.comparing || state.restoring}
      onClick={() => actions.compare(row.backupFileId)}>{t('app.batch_history_compare_current')}</button>}
  </article>;
}
