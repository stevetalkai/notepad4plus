import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowRight, Braces, ChevronDown, CircleAlert, CircleCheck, CircleMinus, Copy, EyeOff, FileCode2, FileCog, FilePen,
  FolderInput, FolderOpen, History, Import, LoaderCircle, MousePointerClick, Search, ShieldCheck, SlidersHorizontal,
  ToggleRight, TriangleAlert, Undo2, X } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { useLocale } from '../../i18n/useLocale.js';
import { planHasWork } from './macImportPlan.js';
import { categoryDetails, categoryLines, categoryTitle, formatImportTime, groupTitle, ignoredLabel, MAC_LIBRARY_PATH,
  problemSource, resultTitle, statusText } from './macImportPresentation.js';
import './macImport.css';

const ICONS = { scripts: FileCode2, builtins: ToggleRight, selected: MousePointerClick, snippets: Braces,
  settings: SlidersHorizontal, searchHistory: Search, drafts: FilePen };
const STATUS_ICONS = { applied: CircleCheck, restored: CircleCheck, partial: TriangleAlert, changed: CircleMinus,
  unchanged: CircleMinus, kept: CircleMinus, failed: CircleAlert };

// R14: import scripts and settings copied from the macOS edition.
export function MacImportDialog({ controller, clipboardPlatform }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  return state.open ? <MacImportSheet state={state} controller={controller} clipboardPlatform={clipboardPlatform} /> : null;
}

function MacImportSheet({ state, controller, clipboardPlatform }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  const { step, busy, plan } = state;
  const selected = plan?.categories.some(category => category.selected && category.available);
  return <dialog className="app-dialog mac-import-dialog" ref={ref} aria-labelledby="mac-import-title"
    onCancel={event => { event.preventDefault(); controller.close(); }}>
    <header className="mac-import-header">
      <span className="mac-import-logo"><Import size={17} /></span>
      <div><h2 id="mac-import-title">{t('app.mac_import.title')}</h2><p>{t('app.mac_import.subtitle')}</p></div>
      {busy && <LoaderCircle size={16} className="mac-import-spin" />}
      <button className="mac-import-close" onClick={controller.close} disabled={busy} aria-label={t('app.dismiss_dialog')}><X size={16} /></button>
    </header>
    <div className="mac-import-body">
      {(step === 'choose' || step === 'reading') && <ChooseStep state={state} controller={controller} clipboardPlatform={clipboardPlatform} />}
      {(step === 'preview' || step === 'applying') && <PreviewStep plan={plan} controller={controller} disabled={busy} />}
      {step === 'result' && <Results title={t('app.mac_import.result_title')} results={state.results} lists={controller.targets.lists()} />}
      {step === 'undone' && <Results title={t('app.mac_import.undo_title')} results={state.undoResults} lists={controller.targets.lists()} />}
      {state.error && <p className="mac-import-error" role="alert"><CircleAlert size={14} /><span>{state.error}</span></p>}
    </div>
    <footer className="mac-import-footer">
      {step === 'reading' && <span className="mac-import-progress">{t('app.mac_import.reading')}</span>}
      {step === 'applying' && <span className="mac-import-progress">{t('app.mac_import.importing')}</span>}
      {(step === 'preview' || step === 'applying') && <>
        <button onClick={controller.back} disabled={busy}>{t('app.back')}</button>
        <button onClick={controller.close} disabled={busy}>{t('app.cancel')}</button>
        <button className="primary-button" onClick={controller.apply} disabled={busy || !selected}>{t('app.mac_import.import_selected')}</button>
      </>}
      {step === 'result' && <>
        <button onClick={controller.undo} disabled={busy}><Undo2 size={14} />{t('app.mac_import.undo_this')}</button>
        <button className="primary-button" onClick={controller.close} disabled={busy}>{t('app.ok')}</button>
      </>}
      {(step === 'choose' || step === 'reading' || step === 'undone') && <button className={step === 'undone' ? 'primary-button' : ''}
        onClick={controller.close} disabled={busy}>{t(step === 'undone' ? 'app.ok' : 'app.close')}</button>}
    </footer>
  </dialog>;
}

function ChooseStep({ state, controller, clipboardPlatform }) {
  const locale = useLocale();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await clipboardPlatform.writeClipboardText({ text: MAC_LIBRARY_PATH, columnBlockLineCount: null }); setCopied(true); }
    catch { setCopied(false); }
  };
  const time = formatImportTime(state.lastImport?.createdAt, locale);
  return <>
    <ol className="mac-import-steps">
      <li><span className="mac-import-step-number">1</span><p>{t('app.mac_import.step_quit')}</p></li>
      <li><span className="mac-import-step-number">2</span><div>
        <p>{t('app.mac_import.step_copy')}</p>
        <div className="mac-import-path"><code>{MAC_LIBRARY_PATH}</code>
          <button onClick={copy}>{copied ? <CircleCheck size={13} /> : <Copy size={13} />}{t('app.mac_import.copy_path')}</button></div>
      </div></li>
      <li><span className="mac-import-step-number">3</span><p>{t('app.mac_import.step_choose')}</p></li>
    </ol>
    <div className="mac-import-pickers">
      <button className="mac-import-picker" onClick={() => controller.pick('folder')} disabled={state.busy}>
        <FolderOpen size={24} /><span>{t('app.mac_import.choose_folder')}</span></button>
      <button className="mac-import-picker" onClick={() => controller.pick('file')} disabled={state.busy}>
        <FileCog size={24} /><span>{t('app.mac_import.choose_file')}</span></button>
    </div>
    <p className="mac-import-privacy"><ShieldCheck size={14} /><span>{t('app.mac_import.privacy')}</span></p>
    {state.lastImport && time && <div className="mac-import-last"><History size={14} />
      <span>{t('app.mac_import.last_import_placeholder', { time })}</span>
      <button onClick={controller.undo} disabled={state.busy}><Undo2 size={13} />{t('app.mac_import.undo_last')}</button>
    </div>}
  </>;
}

function PreviewStep({ plan, controller, disabled }) {
  return <>
    <div className="mac-import-source"><FolderInput size={14} />
      <span>{t('app.mac_import.source_placeholder', { name: plan.label })}</span>
      {plan.formats.map(format => <span key={format} className="mac-import-chip">{format}</span>)}
    </div>
    {(plan.problems.length > 0 || plan.skippedKeys.length > 0) && <ul className="mac-import-problems">
      {plan.problems.map((problem, index) => <li key={index}><TriangleAlert size={13} />
        <span>{`${problemSource(problem.source)} · ${errorMessage(problem)}`}</span></li>)}
      {plan.skippedKeys.length > 0 && <li><TriangleAlert size={13} />
        <span title={plan.skippedKeys.join('\n')}>{t('app.mac_import.skipped_keys_placeholder', { count: plan.skippedKeys.length })}</span></li>}
    </ul>}
    {!planHasWork(plan) && <p className="mac-import-uptodate"><CircleCheck size={14} />{t('app.mac_import.nothing_to_import')}</p>}
    <div className="mac-import-categories">
      {plan.categories.map(category => <Category key={category.id} category={category} controller={controller} disabled={disabled} />)}
    </div>
    {plan.ignored.length > 0 && <section className="mac-import-ignored">
      <h3><EyeOff size={13} />{t('app.mac_import.ignored_title')}</h3>
      <div>{plan.ignored.map(item => <span key={item.id} className="mac-import-chip">{`${ignoredLabel(item.id)} · ${item.count}`}</span>)}</div>
    </section>}
  </>;
}

function Category({ category, controller, disabled }) {
  const [expanded, setExpanded] = useState(false);
  const Icon = category.icon ?? ICONS[category.id];
  const details = categoryDetails(category);
  const expandable = category.items?.length > 0 || details.length > 0;
  return <section className={`mac-import-card${category.available ? '' : ' is-disabled'}`}>
    <div className="mac-import-card-head">
      <label>
        <input type="checkbox" checked={category.selected && category.available} disabled={!category.available || disabled}
          onChange={() => controller.toggleCategory(category.id)} />
        <span className="mac-import-card-icon"><Icon size={15} /></span>
        <span className="mac-import-card-title">{categoryTitle(category)}</span>
        {category.optional && <span className="mac-import-optional">{t('app.mac_import.optional')}</span>}
      </label>
      {expandable && <button className="mac-import-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {t('app.mac_import.show_details')}<ChevronDown size={13} /></button>}
    </div>
    <div className="mac-import-card-lines">{categoryLines(category).map(line => <p key={line}>{line}</p>)}</div>
    {expanded && category.items && <SettingItems items={category.items} controller={controller} disabled={disabled} />}
    {expanded && !category.items && <ul className="mac-import-details">{details.slice(0, 200).map((line, index) => <li key={index}>{line}</li>)}</ul>}
  </section>;
}

function SettingItems({ items, controller, disabled }) {
  const groups = [...new Set(items.map(item => item.group))];
  return <div className="mac-import-settings">{groups.map(group => <div key={group} className="mac-import-setting-group">
    <h4>{groupTitle(group)}</h4>
    {items.filter(item => item.group === group).map(item => <label key={item.id} className="mac-import-setting">
      <input type="checkbox" checked={item.selected} disabled={disabled} onChange={() => controller.toggleItem(item.id)} />
      <span className="mac-import-setting-label">{item.label}</span>
      <span className="mac-import-setting-values"><Value item={item} value={item.before} /><ArrowRight size={12} />
        <Value item={item} value={item.after} /></span>
      {item.note && <span className="mac-import-note">{t('app.mac_import.note_mac_default')}</span>}
    </label>)}
  </div>)}</div>;
}

function Value({ item, value }) {
  const text = item.display(value);
  return item.kind === 'color' ? <span className="mac-import-color"><i style={{ background: text }} />{text}</span>
    : <span className="mac-import-value">{text}</span>;
}

function Results({ title, results, lists }) {
  const failed = results.some(result => result.status === 'failed');
  return <div className="mac-import-results">
    <h3>{failed ? <TriangleAlert size={16} /> : <CircleCheck size={16} />}{title}</h3>
    {failed && <p className="mac-import-warning">{t('app.mac_import.result_partial')}</p>}
    <ul>{results.map(result => {
      const Icon = STATUS_ICONS[result.status] ?? CircleMinus;
      return <li key={result.id} className={`status-${result.status}`}><Icon size={14} />
        <span className="mac-import-result-label">{resultTitle(result.id, lists)}</span>
        <span className="mac-import-result-status">{statusText(result)}</span></li>;
    })}</ul>
  </div>;
}
