import { useEffect, useRef } from 'react';
import {
  AlignLeft, AlignRight, AlignJustify, ArrowDown, ArrowUp, ArrowLeftToLine, ArrowRightToLine,
  ArrowLeftRight, Braces, CaseSensitive, CircleX, History, List, ListChecks, Pilcrow,
  Replace, ReplaceAll, Search, SquareAsterisk, X, SearchX,
} from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { useDialogDrag } from '../dialogs/useDialogDrag.js';
import { SearchPanelMenu } from './SearchPanelMenu.jsx';
import { SEARCH_PANEL_MODES } from './searchPanelModes.js';
import { searchPanelKeyboardAction, searchPanelWindowAction } from './searchPanelKeyboard.js';
import { useSearchPanelBackdrop } from './searchPanelBackdrop.js';
import './searchPanel.css';

const modeIcons = { contains: Search, left: AlignLeft, right: AlignRight, word: SquareAsterisk,
  lineLeft: ArrowLeftToLine, lineRight: ArrowRightToLine, line: AlignJustify, multiLine: ListChecks, paragraph: Pilcrow };
const modeTitle = mode => t(mode.titleKey);

export function EditorSearchPanel({ state, actions }) {
  return state.open ? <OpenSearchPanel state={state} actions={actions} /> : null;
}

function OpenSearchPanel({ state, actions }) {
  const ref = useRef(null), query = useRef(null), backdrop = useRef(null), backdropPress = useRef(false);
  const latest = useRef({ state, actions });
  latest.current = { state, actions };
  const drag = useDialogDrag(ref);
  useSearchPanelBackdrop(ref, backdrop);
  useEffect(() => { ref.current.show(); query.current.focus(); }, []);
  useEffect(() => {
    const window = ref.current.ownerDocument.defaultView;
    const keyboard = event => {
      const action = searchPanelWindowAction(event, ref.current);
      if (!action) return;
      event.preventDefault(); event.stopPropagation();
      const current = latest.current;
      if (action === 'closePanel' || (!current.state.disabled && !current.state.busy)) current.actions[action]();
    };
    window.addEventListener('keydown', keyboard, true);
    return () => window.removeEventListener('keydown', keyboard, true);
  }, []);
  const disabled = !!state.disabled || !!state.busy;
  const mode = SEARCH_PANEL_MODES.find(item => item.id === state.matchMode) ?? SEARCH_PANEL_MODES[0];
  const summary = state.summary ?? { currentMatch: 0, totalMatches: 0 };
  const error = !state.error ? null : typeof state.error === 'string' ? state.error
    : state.error.localizationKey ? t(state.error.localizationKey, state.error.params ?? {}) : errorMessage(state.error);
  const history = state.history ?? [];
  return <><div ref={backdrop} className="search-panel-backdrop" aria-hidden="true"
    onPointerDown={event => { backdropPress.current = event.button === 0 && event.isPrimary !== false; }}
    onPointerCancel={() => { backdropPress.current = false; }} onClick={event => {
      const close = backdropPress.current && event.target === event.currentTarget;
      backdropPress.current = false;
      if (close) actions.closePanel();
    }} />
    <dialog ref={ref} className="app-dialog editor-search-panel" aria-labelledby="editor-search-panel-title"
    aria-modal="false" onPointerDownCapture={() => { backdropPress.current = false; actions.cancelPreview?.(); }}
    onCancel={event => { event.preventDefault(); actions.closePanel(); }} onKeyDown={event => {
      const action = searchPanelKeyboardAction(event);
      // Window accelerators are handled above; ordinary Enter only searches from either form field.
      if (action !== 'next' || !event.target.matches('#editor-search-query, #editor-search-replacement')) return;
      event.preventDefault(); event.stopPropagation();
      if (!disabled) actions.next();
    }}>
    <div className="search-panel-brand" />
    <header className="search-panel-heading" {...drag}>
      <span className="search-panel-badge"><Search size={15} aria-hidden="true" /></span>
      <h2 id="editor-search-panel-title">{t('app.search_replace')}</h2>
      {state.group && <span>{t('app.editor_group_number_placeholder', { group: state.group })}</span>}
      <span className="search-panel-summary" role="status" aria-live="polite">{summary.currentMatch} / {summary.totalMatches}</span>
      <button className="search-panel-close" onClick={actions.closePanel} aria-label={t('app.dismiss_dialog')} title={`${t('app.close')} · Esc`}><X size={12} /></button>
    </header>
    <div className="search-panel-body">
      <div className="search-panel-field-row">
        <label htmlFor="editor-search-query">{t('app.find_2')}</label>
        <div className="search-panel-input"><Search size={13} aria-hidden="true" />
          <input id="editor-search-query" ref={query} value={state.query} onChange={event => actions.setQuery(event.target.value)}
            placeholder={t(state.isRegex ? 'app.enter_regex' : 'app.enter_keyword')} disabled={disabled}
            autoComplete="off" spellCheck={false} />
          {!!state.query && <button disabled={disabled} aria-label={t('app.clear')} onClick={() => { actions.setQuery(''); query.current.focus(); }}><CircleX size={14} /></button>}
          {!!history.length && <SearchPanelMenu className="search-panel-history" title={t('app.search_recent_searches')} Icon={History}
            disabled={disabled} items={[...history.map((term, index) => ({ id: String(index), label: term })),
              { id: 'clear', label: t('app.clear_history'), destructive: true }]}
            onSelect={id => { if (id === 'clear') actions.clearHistory(); else actions.useHistory(history[Number(id)]); query.current.focus(); }} />}
        </div>
        <SearchAction titleKey="app.find_next" Icon={ArrowDown} accent="blue" disabled={disabled} onClick={actions.next} />
      </div>
      <div className="search-panel-field-row">
        <label htmlFor="editor-search-replacement">{t('app.replace_with')}</label>
        <div className="search-panel-input search-panel-replacement"><Replace size={13} aria-hidden="true" />
          <input id="editor-search-replacement" value={state.replaceText} onChange={event => actions.setReplaceText(event.target.value)}
            placeholder={t('app.enter_replacement_text')} disabled={disabled || state.isMultiKeyword} autoComplete="off" spellCheck={false} />
          {!!state.replaceText && <button disabled={disabled || state.isMultiKeyword} aria-label={t('app.clear')}
            onClick={() => actions.setReplaceText('')}><CircleX size={14} /></button>}
        </div><span className="search-panel-field-spacer" />
      </div>
      <div className="search-panel-options">
        {!state.isRegex && <SearchPanelMenu label={modeTitle(mode)} title={t('app.search_match_mode')} Icon={modeIcons[mode.icon]}
          selectedId={mode.id} disabled={disabled} items={SEARCH_PANEL_MODES.map(item => ({ id: item.id,
            label: modeTitle(item), Icon: modeIcons[item.icon] }))} onSelect={actions.selectMatchMode} />}
        <button className="search-panel-chip search-panel-case" aria-pressed={!!state.matchCase} disabled={disabled}
          onClick={() => actions.setMatchCase(!state.matchCase)}><CaseSensitive size={12} aria-hidden="true" />{t('app.match_case')}</button>
        <button className="search-panel-chip search-panel-regex" aria-pressed={!!state.isRegex} disabled={disabled}
          onClick={() => actions.setRegex(!state.isRegex)}><Braces size={12} aria-hidden="true" />{t('app.advanced_regex')}</button>
      </div>
      {error ? <div className="search-panel-notice search-panel-error" role="alert">{error}</div>
        : !!state.query && summary.totalMatches === 0 && !disabled && <div className="search-panel-notice" role="status">
          <SearchX size={12} aria-hidden="true" />{t('app.search_no_match_hint')}</div>}
      <div className="search-panel-actions">
        <SearchAction titleKey="app.find_previous" Icon={ArrowUp} disabled={disabled} onClick={actions.previous} />
        <SearchAction titleKey="app.replace_current" Icon={ArrowLeftRight} disabled={disabled || !state.canReplace} onClick={actions.replaceCurrent} />
        <SearchAction titleKey="app.replace_all" Icon={ReplaceAll} accent="teal" disabled={disabled || !state.canReplace} onClick={actions.replaceAll} />
        <span className="search-panel-action-spacer" />
        <SearchAction titleKey="app.find_in_current_file" Icon={List} accent="violet" disabled={disabled} onClick={actions.findAll} />
      </div>
    </div>
  </dialog></>;
}

function SearchAction({ titleKey, Icon, accent, disabled, onClick }) {
  return <button className={`search-panel-action ${accent ? `search-accent-${accent}` : 'search-action-ghost'}`}
    type="button" disabled={disabled} onClick={onClick}><Icon size={12} aria-hidden="true" />{t(titleKey)}</button>;
}
