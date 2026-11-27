import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AlignLeft, BadgeCheck, Briefcase, ChartColumn, ChevronDown, ChevronRight, CircleArrowRight, Contact, Copy, FileCheck2,
  FileText, Hand, Heart, Leaf, Lightbulb, ListChecks, LoaderCircle, Mail, PenLine, ScanSearch, Smile, Sparkles,
  TriangleAlert, Type, WandSparkles, X, Zap } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { calculateTextDiff } from '../textDiff/calculateTextDiff.js';
import { SideBySideDiff } from '../textDiff/SideBySideDiff.jsx';
import { humanizerCategoryKey } from './humanizer.js';
import { DEFAULT_EXPANDED_SECTIONS, WRITING_OPERATIONS, WRITING_SECTIONS, writingOperation } from './writingAssistantPrompts.js';
import { previewText } from './writingAssistantPreview.js';
import './writingAssistant.css';

const ICONS = { check: BadgeCheck, sparkles: Sparkles, type: Type, wand: WandSparkles, heart: Heart, scan: ScanSearch, hand: Hand,
  badge: Contact, smile: Smile, zap: Zap, arrow: CircleArrowRight, align: AlignLeft, leaf: Leaf, briefcase: Briefcase,
  list: ListChecks, chart: ChartColumn, mail: Mail, file: FileText, bulb: Lightbulb };
const DRAFTS = WRITING_OPERATIONS.filter(operation => operation.section === 'draft');
const operationTitle = id => t(`app.writing_assistant.operation.${id}`);
const displayTitle = operation => operationTitle(operation.id);

// Fixed main WritingAssistantSheet (1040 x 660): operations on the left, the
// source, report or side-by-side changes on the right.
export function WritingAssistantDialog({ controller, clipboardPlatform }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  return state.open ? <WritingAssistantSheet state={state} controller={controller} clipboardPlatform={clipboardPlatform} /> : null;
}

function Preview({ text, title }) {
  const preview = useMemo(() => previewText(text), [text]);
  return <div className="wa-preview">
    {title && <div className="wa-pane-label">{title}</div>}
    <pre>{preview.text}</pre>
    {preview.truncated && <p className="wa-truncated">{t('app.writing_assistant.preview_truncated')}</p>}
  </div>;
}

function ResultDiff({ result, controller, clipboardPlatform }) {
  const diff = useMemo(() => calculateTextDiff(result.input, result.output), [result.input, result.output]);
  return <div className="wa-diff">
    <div className="wa-diff-stats">
      {diff.summary.hasChanges ? <>
        <span className="wa-added">+{diff.summary.addedLines}</span><span className="wa-removed">-{diff.summary.removedLines}</span>
        <span>{t('app.changed_lines_placeholder', { count: diff.summary.changedLines })}</span>
      </> : <span>{t('app.writing_diff.no_changes')}</span>}
    </div>
    <SideBySideDiff pairedRows={diff.pairedRows} t={t} clipboardPlatform={clipboardPlatform}
      headers={[t('app.writing_assistant.original'), t('app.writing_assistant.result_report')]} />
    <div className="wa-footer">
      <button onClick={controller.discard}>{t('app.ai_discard')}</button>
      <button className="primary-button" disabled={!diff.summary.hasChanges} onClick={controller.apply}>{t('app.writing_diff.apply_changes')}</button>
    </div>
  </div>;
}

function EmptyState() {
  return <div className="wa-empty">
    <FileCheck2 size={34} />
    <h3>{t('app.writing_assistant.empty_document_title')}</h3>
    <p>{t('app.writing_assistant.empty_document_result')}</p>
    <ul>{['correctness', 'clarity', 'tone', 'feedback'].map(key => <li key={key}><BadgeCheck size={13} />
      {t(`app.writing_assistant.empty_feature_${key}`)}</li>)}</ul>
  </div>;
}

function WritingAssistantSheet({ state, controller, clipboardPlatform }) {
  const ref = useRef(null);
  const [expanded, setExpanded] = useState(() => new Set(DEFAULT_EXPANDED_SECTIONS));
  const [selected, setSelected] = useState(null);
  const [emojis, setEmojis] = useState(false);
  const [draftRequest, setDraftRequest] = useState('');
  const [draftId, setDraftId] = useState('draftEmail');
  useEffect(() => { ref.current.showModal(); }, []);
  const operation = selected ? writingOperation(selected) : null;
  const canRun = !state.running && !!state.input.trim();
  const toggleSection = section => setExpanded(previous => {
    const next = new Set(previous);
    if (next.has(section)) next.delete(section); else next.add(section);
    return next;
  });
  const result = state.result;
  return <dialog className="app-dialog writing-assistant-dialog" ref={ref} aria-labelledby="wa-title"
    onCancel={event => { event.preventDefault(); controller.close(); }}>
    <header className="wa-header">
      <h2 id="wa-title"><span className="wa-logo"><PenLine size={16} /></span>{t('app.writing_assistant.title')}</h2>
      <button className="wa-close" onClick={controller.close} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </header>
    <p className="wa-scope">{t('app.writing_assistant.scope_hint')}</p>
    {state.codeFile && <p className="wa-code-warning"><TriangleAlert size={13} />{t('app.writing_assistant.code_file_warning')}</p>}
    <div className="wa-body">
      <aside className="wa-controls">
        <div className="wa-sections">
          {WRITING_SECTIONS.map(section => {
            const open = expanded.has(section);
            return <section key={section} className="wa-section">
              <button className="wa-section-title" aria-expanded={open} onClick={() => toggleSection(section)}>
                {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}{t(`app.writing_assistant.section.${section}`)}</button>
              {open && <div className="wa-operations">
                {WRITING_OPERATIONS.filter(item => item.section === section).map(item => {
                  const Icon = ICONS[item.icon];
                  return <button key={item.id} className={`wa-operation${selected === item.id ? ' is-selected' : ''}`}
                    disabled={state.running} title={t(`app.writing_assistant.operation.desc.${item.id}`)}
                    aria-pressed={selected === item.id} onClick={() => setSelected(current => current === item.id ? null : item.id)}>
                    <Icon size={14} /><span>{displayTitle(item)}</span></button>;
                })}
              </div>}
            </section>;
          })}
        </div>
        {operation && <div className="wa-confirm">
          <div className="wa-confirm-head">{(() => { const Icon = ICONS[operation.icon]; return <Icon size={15} />; })()}
            <strong>{displayTitle(operation)}</strong></div>
          <p>{t(`app.writing_assistant.operation.desc.${operation.id}`)}</p>
          {operation.emoji && <label className="wa-emoji" title={t('app.writing_assistant.generate_emojis_help')}>
            <input type="checkbox" checked={emojis} onChange={event => setEmojis(event.target.checked)} />
            {t('app.writing_assistant.generate_emojis')}</label>}
          <button className="primary-button" disabled={!canRun}
            onClick={() => controller.run(operation.id, { allowsEmojis: emojis })}>{t('app.writing_assistant.run')}</button>
        </div>}
        <div className="wa-draft">
          <div className="wa-draft-title"><strong>{t('app.writing_assistant.section.draft')}</strong>
            <span>{t('app.writing_assistant.draft_create_hint')}</span></div>
          <textarea value={draftRequest} placeholder={t('app.writing_assistant.draft_placeholder')}
            onChange={event => setDraftRequest(event.target.value)} />
          <div className="wa-draft-actions">
            <select value={draftId} onChange={event => setDraftId(event.target.value)}>
              {DRAFTS.map(item => <option key={item.id} value={item.id}>{operationTitle(item.id)}</option>)}
            </select>
            <button className="primary-button" disabled={state.running || !draftRequest.trim()}
              onClick={() => controller.run(draftId, { draftRequest })}>{t('app.writing_assistant.run')}</button>
          </div>
        </div>
      </aside>
      <section className="wa-result">
        <div className="wa-result-head"><strong>{result?.title ?? t('app.writing_assistant.section.result')}</strong>
          {result && <span>{t('app.writing_assistant.result_hint')}</span>}</div>
        {state.findings.length > 0 && <div className="wa-findings">
          <div className="wa-findings-head"><ScanSearch size={13} />{t('app.humanizer_findings_title')}
            <span>{t('app.humanizer_findings_count', { count: state.findings.length })}</span></div>
          <ul>{state.findings.slice(0, 12).map(finding => <li key={finding.id}>
            <button title={t('app.humanizer_jump_to_line')} onClick={() => controller.reveal(finding)}>
              <span className="wa-finding-line">{t('app.humanizer_line_placeholder', { line: finding.line })}</span>
              <span className="wa-finding-category">{t(humanizerCategoryKey(finding.category))}</span>
              <span className="wa-finding-marker">{finding.marker}</span></button></li>)}</ul>
        </div>}
        <div className="wa-result-body">
          {state.running ? <div className="wa-running"><LoaderCircle size={22} className="wa-spin" />
            <span>{t('app.writing_assistant.running')}</span>
            <button onClick={controller.cancel}>{t('app.cancel')}</button></div>
            : result?.mode === 'replace' ? <ResultDiff result={result} controller={controller} clipboardPlatform={clipboardPlatform} />
              : result ? <div className="wa-report">
                <Preview text={result.output} title={t('app.writing_assistant.result_report')} />
                <div className="wa-footer">
                  <button onClick={controller.discard}>{t('app.ai_discard')}</button>
                  <button onClick={controller.copy}><Copy size={13} />{t('app.copy')}</button>
                  <button className="primary-button" disabled>{t('app.apply')}</button>
                </div></div>
                : state.input ? <Preview text={state.input} title={t('app.writing_assistant.original')} />
                  : <EmptyState />}
        </div>
      </section>
    </div>
  </dialog>;
}
