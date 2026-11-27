import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Terminal, X } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { useLocale } from '../../i18n/useLocale.js';
import { useSearchResultsResize } from '../search/searchResultsResize.js';
import { hasScriptReport } from './scriptResultOperations.js';
import { scriptReportText } from './scriptReportText.js';
import './scriptReport.css';

export function ScriptReportPanel({ state, actions }) {
  return state.report ? <OpenScriptReport state={state} actions={actions} /> : null;
}

const modeKey = { analyze: 'app.analyze', transform: 'app.transform', hybrid: 'app.analyze_plus_transform' };

function OpenScriptReport({ state, actions }) {
  const ref = useRef(null), textArea = useRef(null);
  const [view, setView] = useState('list');
  const resize = useSearchResultsResize(ref);
  const locale = useLocale();
  const report = state.report, result = report.result;
  const hasContent = hasScriptReport(result);
  const text = useMemo(() => scriptReportText(report), [report, locale]);
  useEffect(() => { if (view === 'text') textArea.current?.focus(); }, [view]);
  const selectAll = () => { textArea.current?.focus(); textArea.current?.select(); };
  return <section ref={ref} className="script-report-results" aria-labelledby="script-report-title">
    <div className={`script-report-resize ${resize.dragging ? 'is-dragging' : ''}`} role="separator"
      aria-label={t('app.js_script')} aria-orientation="horizontal" tabIndex={0}
      aria-valuemin={Math.round(resize.min)} aria-valuemax={Math.round(resize.max)} aria-valuenow={Math.round(resize.height)}
      onPointerDown={resize.onPointerDown} onDoubleClick={resize.onDoubleClick} onKeyDown={resize.onKeyDown}><span /></div>
    <div className="script-report-panel" style={{ height: resize.height }}>
      <header className="script-report-heading">
        <h2 id="script-report-title">{t('app.script_results_placeholder', { mode: t(modeKey[result.mode]) })}</h2>
        {result.summary?.title && <span className="script-report-heading-summary" title={result.summary.title}>{result.summary.title}</span>}
        {result.diagnostics.length > 0 && <span className="script-report-count">{t('app.placeholder_diagnostics', { count: result.diagnostics.length })}</span>}
        <div className="script-report-view" role="group" aria-label={t('app.result_view')}>
          <button aria-pressed={view === 'list'} onClick={() => setView('list')}>{t('app.list')}</button>
          <button aria-pressed={view === 'text'} onClick={() => setView('text')}>{t('app.text_2')}</button>
        </div><span className="script-report-heading-spacer" />
        {view === 'text' && <button className="script-report-select-all" disabled={!hasContent}
          title={!hasContent ? t('app.script_result_empty_hint') : t('app.select_all')} onClick={selectAll}>{t('app.select_all')}</button>}
        <button className="script-report-copy" disabled={!hasContent} onClick={actions.copyReport}><Copy size={12} />{t('app.copy_all')}</button>
        <button className="script-report-close" title={t('app.close_script_results')} aria-label={t('app.close_script_results')}
          onClick={actions.closeReport}><X size={12} /></button>
      </header>
      {!report.valid && <p className="script-report-stale" role="status">{t('app.script_result_stale')}</p>}
      {state.copyError && <p className="script-report-error" role="alert">{errorMessage(state.copyError)}</p>}
      {!hasContent ? <div className="script-report-empty"><strong>{t('app.current_script_returned_no_output')}</strong>
        <span>{t('app.return_summary_diagnostics_copytext_in_script_output')}</span></div>
        : view === 'text' ? <textarea ref={textArea} className="script-report-text" value={text} readOnly spellCheck={false} wrap="off"
          aria-label={t('app.script_results_placeholder', { mode: t(modeKey[result.mode]) })} />
          : <ScriptReportList report={report} actions={actions} />}
    </div>
  </section>;
}

function ScriptReportList({ report, actions }) {
  const { result } = report;
  return <div className="script-report-list">
    {result.summary && <section className="script-report-summary"><h3>{result.summary.title}</h3>
      {result.summary.detail && <p>{result.summary.detail}</p>}</section>}
    {result.diagnostics.map((diagnostic, index) => <ScriptDiagnostic key={`${index}:${diagnostic.id}`} diagnostic={diagnostic} valid={report.valid} actions={actions} />)}
    {result.logs.length > 0 && <section className="script-report-log-card">
      <header><h3><Terminal size={12} />{t('app.console_n', { count: result.logs.length })}</h3>
        <button onClick={actions.copyLogs}>{t('app.copy')}</button></header>
      <div className="script-report-logs">{result.logs.map((log, index) => <p key={index}
        className={log.startsWith('[error]') ? 'is-error' : log.startsWith('[warn]') ? 'is-warning' : ''}>{log}</p>)}</div>
    </section>}
    {!!result.copyText && <section className="script-report-clipboard-card"><header><h3>{t('app.clipboard_content')}</h3>
      <button onClick={() => actions.copyText()}>{t('app.copy')}</button></header><p>{result.copyText}</p></section>}
  </div>;
}

function ScriptDiagnostic({ diagnostic, valid, actions }) {
  const reveal = () => { if (valid) actions.revealDiagnostic(diagnostic); };
  return <div className="script-report-diagnostic" onClick={event => {
    const selection = event.currentTarget.ownerDocument.getSelection();
    if (!selection?.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return;
    reveal();
  }}>
    <span className="script-diagnostic-line">{t('app.line_placeholder', { line: diagnostic.line })}</span>
    <div className="script-diagnostic-content">
      <div className="script-diagnostic-message"><strong>{diagnostic.message}</strong>
        <span className={`script-diagnostic-severity is-${diagnostic.severity}`}>{t(`app.${diagnostic.severity}`)}</span></div>
      {!!diagnostic.excerpt && <p className="script-diagnostic-excerpt">{diagnostic.excerpt}</p>}
      <div className="script-diagnostic-tools"><span>{t('app.col_placeholder', { start: diagnostic.startColumn, end: diagnostic.endColumn })}</span>
        <button disabled={!valid} onClick={event => { event.stopPropagation(); reveal(); }}>{t('app.locate')}</button>
        <button onClick={event => { event.stopPropagation(); actions.copyText(diagnostic.message); }}>{t('app.copy')}</button>
      </div>
    </div>
  </div>;
}
