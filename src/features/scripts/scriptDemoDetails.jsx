import { AlertTriangle, CheckCircle2, ChevronRight, CircleX, Equal, FileSearch, Minus, Plus } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { hasScriptReport } from './scriptResultOperations.js';

const message = error => error?.localizationKey ? t(error.localizationKey, error.params) : error ? errorMessage(error) : '';

export function ScriptDemoDetailHeader({ state, actions }) {
  const result = state.result, summary = result?.diffSummary;
  const changed = !!summary?.hasChanges;
  const error = state.error ?? result?.error;
  const report = result?.executionResult;
  const status = message(error) || report?.summary?.title
    || t(changed ? 'app.script_demo_completed_with_changes' : 'app.script_demo_completed_no_changes');
  const StatusIcon = error ? CircleX : CheckCircle2;
  return <div className="script-demo-detail-header">
    <div className="script-demo-detail-tabs" role="group" aria-label={t('app.result_view')}>
      <button type="button" aria-pressed={state.detailTab === 'diff'} onClick={() => actions.selectDetail('diff')}>{t('app.script_demo_diff')}</button>
      <button type="button" aria-pressed={state.detailTab === 'report'} onClick={() => actions.selectDetail('report')}>{t('app.script_demo_report')}</button>
    </div>
    {(result || error) && <span className={`script-demo-status ${error ? 'is-error' : ''}`} role="status" title={status}>
      <StatusIcon size={11} aria-hidden="true" /><span>{status}</span></span>}
    {report && hasScriptReport(report) && changed && state.detailTab === 'diff'
      && <button type="button" className="script-demo-report-hint" onClick={() => actions.selectDetail('report')}>
        <FileSearch size={10} aria-hidden="true" />{t('app.script_demo_report_has_content')}<ChevronRight size={9} aria-hidden="true" /></button>}
    <span className="script-demo-detail-spacer" />
    {changed && <><span className="script-demo-summary-chip is-added"><Plus size={10} aria-hidden="true" />
      {t('app.placeholder', { label: t('app.added'), count: summary.addedLines })}</span>
      <span className="script-demo-summary-chip is-removed"><Minus size={10} aria-hidden="true" />
        {t('app.placeholder', { label: t('app.removed'), count: summary.removedLines })}</span></>}
  </div>;
}

export function ScriptDemoDetails({ state }) {
  const result = state.result;
  if (state.detailTab !== 'report') {
    if (!result?.diffSummary?.hasChanges || !result.diffRows.length) return <EmptyDetail icon={Equal}
      title={t('app.script_demo_no_diff')} detail={t('app.script_demo_no_diff_detail')} />;
    return <div className="script-demo-unified-diff">{result.diffRows.map(row => row.kind === 'omitted'
      ? <div key={row.id} className="script-demo-diff-omitted">{t(row.omittedTextKey, { count: row.omittedLineCount })}</div>
      : <div key={row.id} className={`script-demo-diff-row is-${row.kind}`}>
        <span className="script-demo-diff-marker" aria-hidden="true">{row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '}</span>
        <span className="script-demo-diff-number" aria-hidden="true">{row.oldLineNumber ?? ''}</span>
        <span className="script-demo-diff-number" aria-hidden="true">{row.newLineNumber ?? ''}</span>
        <span className="script-demo-diff-text">{row.text.replaceAll('\t', '    ')}</span>
      </div>)}</div>;
  }
  if (result?.error) return <EmptyDetail icon={AlertTriangle} title={t('app.script_demo_failed')} detail={message(result.error)} />;
  const report = result?.executionResult;
  if (!report || !hasScriptReport(report)) return <EmptyDetail icon={FileSearch}
    title={t('app.script_demo_no_report')} detail={t('app.script_demo_no_report_detail')} />;
  return <div className="script-demo-report">
    {report.summary && <ReportCard title={report.summary.title} detail={report.summary.detail} />}
    {report.diagnostics.length > 0 && <section className="script-demo-report-card">
      <h3 className="script-demo-diagnostics-title">{t('app.placeholder_diagnostics', { count: report.diagnostics.length })}</h3>
      {report.diagnostics.map((diagnostic, index) => <div key={`${index}:${diagnostic.id}`} className="script-demo-diagnostic">
        <span className="script-demo-diagnostic-line">{t('app.line_placeholder', { line: diagnostic.line })}</span>
        <div><div className="script-demo-diagnostic-message"><strong>{diagnostic.message}</strong>
          <span>{t(`app.${diagnostic.severity}`)}</span></div>{diagnostic.excerpt && <p>{diagnostic.excerpt}</p>}</div>
      </div>)}
    </section>}
    {report.logs.length > 0 && <ReportCard title={t('app.console_n', { count: report.logs.length })} detail={report.logs.join('\n')} />}
    {report.copyText && <ReportCard title={t('app.additional_text')} detail={report.copyText} />}
  </div>;
}

function ReportCard({ title, detail }) {
  return <section className="script-demo-report-card"><h3>{title}</h3>{detail && <p>{detail}</p>}</section>;
}

function EmptyDetail({ icon: Icon, title, detail }) {
  return <div className="script-demo-empty-detail"><Icon size={22} aria-hidden="true" /><strong>{title}</strong><p>{detail}</p></div>;
}
