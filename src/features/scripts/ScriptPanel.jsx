import { useEffect, useRef } from 'react';
import { Braces, ChevronDown, FileDown, FileUp, Info, LoaderCircle, MoreHorizontal,
  Play, Save, Square, Terminal, X } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { useDialogDrag } from '../dialogs/useDialogDrag.js';
import { searchPanelWindowAction } from '../search/searchPanelKeyboard.js';
import { ScriptCodeEditor } from './ScriptCodeEditor.jsx';
import { scriptPluginName, scriptPluginSummary } from './scriptPluginPresentation.js';
import { ScriptGroupedMenu } from './ScriptGroupedMenu.jsx';
import { ScriptPluginBadge } from './ScriptPluginBadge.jsx';
import { ScriptLibraryStatus } from './ScriptLibraryStatus.jsx';
import { ScriptSaveCopyDialog } from './ScriptSaveCopyDialog.jsx';
import { ScriptPinControls } from './ScriptPinControls.jsx';
import { ScriptShareControl } from './ScriptShareControl.jsx';
import { ScriptAIGuideButton } from '../ai/ScriptAIControls.jsx';
import { contributions } from '../../extensions.js';
import './scriptPanel.css';
import './scriptPackage.css';

export function ScriptPanel({ state, actions, appearance, clipboardPlatform, windowed = false }) {
  const selected = state.selectedPlugin ?? state.plugins.find(plugin => plugin.id === state.selectedId);
  return <>{state.open && <OpenScriptPanel state={state} actions={actions} appearance={appearance} clipboardPlatform={clipboardPlatform} windowed={windowed} />}
    <ScriptSaveCopyDialog state={state.saveCopy} library={state.library} actions={actions} editable={!!selected?.editable} /></>;
}

function OpenScriptPanel({ state, actions, appearance, clipboardPlatform, windowed }) {
  const ref = useRef(null), codeEditor = useRef(null);
  const latest = useRef(null);
  const drag = useDialogDrag(ref);
  const selected = state.selectedPlugin ?? state.plugins.find(plugin => plugin.id === state.selectedId);
  const name = selected ? scriptPluginName(selected, t) : '';
  const summary = selected ? scriptPluginSummary(selected, t) : '';
  const libraryBusy = !state.library?.ready || !!state.library?.saving;
  const writable = !!state.library?.writable;
  const packageBlocked = !!state.packages?.busy || !!state.packages?.open || !!state.demoProtected || !!state.share?.busy;
  const blocked = state.busy || packageBlocked || !!state.clientBlocked;
  const editorBlocked = state.busy || packageBlocked || !!state.clientBusy;
  latest.current = { actions, packageBlocked };
  useEffect(() => {
    const dialog = ref.current, window = dialog.ownerDocument.defaultView;
    if (!windowed) dialog.show();
    const keyDown = event => {
      if (latest.current.packageBlocked || searchPanelWindowAction(event, dialog) !== 'closePanel') return;
      event.preventDefault(); latest.current.actions.closePanel();
    };
    window.addEventListener('keydown', keyDown);
    return () => { window.removeEventListener('keydown', keyDown); if (!windowed) dialog.close(); };
  }, [windowed]);
  const failure = state.packages?.open ? null : state.share?.error ?? state.packages?.error ?? state.error;
  const error = failure?.localizationKey ? t(failure.localizationKey, failure.params)
    : failure ? errorMessage(failure) : null;
  const Container = windowed ? 'section' : 'dialog';
  return <Container ref={ref} className={`app-dialog script-panel${windowed ? ' script-panel-windowed' : ''}`} aria-modal={windowed ? undefined : 'false'} aria-labelledby="script-panel-title"
    onCancel={event => { event.preventDefault(); if (!packageBlocked) actions.closePanel(); }}>
    <header className="script-panel-heading" onPointerDown={windowed ? undefined : drag.onPointerDown} onDoubleClick={windowed ? undefined : drag.onDoubleClick}>
      <h2 id="script-panel-title"><Terminal size={18} />{t('app.js_script')}</h2>
      <div className="script-panel-tools">
        <button className="script-tool script-save-copy" disabled={!selected || blocked || libraryBusy || !writable}
          title={t(selected?.editable ? 'app.save_as_my_script' : 'app.copy_as_my_script')}
          aria-label={t(selected?.editable ? 'app.save_as_my_script' : 'app.copy_as_my_script')} onClick={actions.openSaveCopy}><Save size={15} /></button>
        <ScriptAIGuideButton clipboardPlatform={clipboardPlatform} />
        <ScriptShareControl share={state.share} selected={selected} disabled={blocked || !state.library?.ready} actions={actions} />
        <details className="script-future-menu script-package-menu app-popover" onKeyDown={event => {
          if (event.key !== 'Escape' || event.nativeEvent?.isComposing || event.isComposing) return;
          event.preventDefault(); event.stopPropagation(); event.currentTarget.open = false;
        }}>
          <summary className="script-tool" aria-disabled={blocked || !state.library?.ready}
            tabIndex={blocked || !state.library?.ready ? -1 : 0}
            onClick={event => { if (blocked || !state.library?.ready) event.preventDefault(); }}
            aria-label={`${t('app.import_script')} / ${t('app.export_file')}`}><MoreHorizontal size={16} /></summary>
          <div className="script-future-menu-content">
            <button disabled={blocked || !state.library?.ready || !writable} onClick={event => {
              event.currentTarget.closest('details').open = false; actions.pickPackage();
            }}><FileUp size={13} />{t('app.import_script')}</button>
            {selected?.editable && <button disabled={blocked || !state.library?.ready} onClick={event => {
              event.currentTarget.closest('details').open = false; actions.exportPackage();
            }}><FileDown size={13} />{t('app.export_file')}</button>}
          </div>
        </details>
        <button className="script-tool" disabled={!selected?.editable || !state.library?.ready || blocked} title={t('app.format_document')}
          aria-label={t('app.format_document')} onClick={() => codeEditor.current?.format()}><Braces size={15} /></button>
        {state.busy ? <button className="script-tool script-stop" disabled={state.phase === 'stopping'}
          title={t('app.cancel')} aria-label={t('app.cancel')} onClick={actions.cancel}><Square size={13} /></button>
          : <button className="script-tool script-run" disabled={blocked || !selected || !state.library?.ready || selected.isEnabled === false || !state.source.trim()}
            title={t('app.run_script_placeholder', { name })} aria-label={t('app.run_script_placeholder', { name })}
            onClick={actions.runCurrent}><Play size={15} fill="currentColor" /></button>}
        <button className="script-tool" disabled={packageBlocked || !!state.clientBlocked} title={t('app.close_script_window')} aria-label={t('app.close_script_window')}
          onClick={actions.closePanel}><X size={14} /></button>
      </div>
    </header>
    <div className="script-panel-body">
      <section className="script-selector" aria-label={t('app.script')}>
        <div className="script-selector-main">
          <div className="script-selector-field">{selected ? <ScriptPluginBadge plugin={selected} size={18} /> : <Terminal size={15} />}
            <ScriptGroupedMenu plugins={state.plugins} selectedId={state.selectedId} disabled={blocked || !state.library?.ready}
              ariaLabel={t('app.script')} className="script-selector-menu" onSelect={id => actions.selectScript(id)}>
              <span className="script-selector-name">{selected ? (selected.isEnabled === false
                ? t('app.placeholder_disabled', { name: scriptPluginName(selected, t) }) : scriptPluginName(selected, t)) : t('app.script')}</span>
            </ScriptGroupedMenu>
          </div>
          {selected && !selected.editable && <span className="script-readonly-badge">{t('app.built_in_script_read_only_badge')}</span>}
          <label className="script-enabled-control"><input type="checkbox" checked={selected?.isEnabled !== false}
            disabled={!selected || blocked || libraryBusy || !writable}
            onChange={event => actions.setEnabled(event.target.checked)} />{t('app.enable')}</label>
          <button className="script-demo-button" disabled={!state.canOpenDemo || !!state.clientBlocked} onClick={actions.openDemo}>{t('app.script_demo')}</button>
        </div>
        <ScriptPinControls state={{ ...state, busy: blocked }} actions={actions} />
      </section>
      {selected && <p className="script-selected-hint">{t(selected.editable
        ? 'app.editable_script_only_current_file_text_is_allowed_network_file_process'
        : 'app.built_in_script_read_only_can_be_enabled_disabled_and_executed_directly')}</p>}
      {summary && <p className="script-selected-summary">{summary}</p>}
      <ScriptLibraryStatus library={state.library} actions={actions} />
      <ScriptContextReference />
      <div className="script-code-surface">
        <ScriptCodeEditor ref={codeEditor} scriptId={state.selectedId} source={state.source} editable={!!selected?.editable && !!state.library?.ready}
          busy={editorBlocked} appearance={appearance} onChange={actions.setSource} clipboardPlatform={clipboardPlatform} />
      </div>
      {/* Extensions add sections under the code through `scriptPanelSections: [Component]`;
          `actions.extension(name, ...args)` runs their main-window scriptActions. */}
      {contributions('scriptPanelSections').map((Section, index) => <Section key={index} selected={selected} scriptName={name}
        actions={actions} clipboardPlatform={clipboardPlatform} disabled={blocked || !state.library?.ready} />)}
      {state.busy && <p className="script-phase" role="status"><LoaderCircle size={12} />
        {t(state.phase === 'stopping' ? 'app.script_stopping' : 'app.script_running')}</p>}
      {state.share?.busy && <p className="script-phase" role="status"><LoaderCircle size={12} />{t('app.script_share_preparing')}</p>}
      {error && <p className="script-panel-error" role="alert">{error}</p>}
      {!error && state.share?.notice && <p className="script-phase" role="status">
        {t(state.share.notice.localizationKey, state.share.notice.params)}</p>}
      {!error && !state.share?.notice && state.packages?.notice && <p className="script-phase" role="status">
        {t(state.packages.notice.localizationKey, state.packages.notice.params)}</p>}
      {!error && !state.share?.notice && !state.packages?.notice && state.notice && <p className="script-phase" role="status">{t(`app.error.${state.notice.code}`)}</p>}
    </div>
  </Container>;
}

const contextFields = [['ctx.text', 'string'], ['ctx.selection', 'string'], ['ctx.cursor', '{line, column}'],
  ['ctx.fileName', 'string'], ['ctx.eol', 'string'], ['ctx.params', 'object'], ['ctx.api', 'object']];
const returnExamples = [
  ['app.transform', 'return {mode:"transform",transform:{text:ctx.text.toUpperCase()}};'],
  ['app.analyze', 'return {mode:"analyze",summary:{title:"Word count",detail:ctx.text.split(/\\s+/).length+" words"}};'],
  ['app.analyze_plus_transform', 'return {mode:"hybrid",transform:{text:ctx.text.trim()},summary:{title:"Trimmed"}};'],
];

function ScriptContextReference() {
  return <details className="script-context-reference">
    <summary><Info size={12} /><span>{t('app.script_ctx_reference')}</span><ChevronDown size={10} /></summary>
    <div className="script-context-content">
      <p>{t('app.script_context_hint')}</p>
      <h3>{t('app.script_input_fields')}</h3>
      <div className="script-context-fields">{contextFields.map(([field, type]) => <div key={field}><code>{field}</code><code>{type}</code></div>)}</div>
      <h3>{t('app.script_return_shapes')}</h3>
      {returnExamples.map(([key, source]) => <div className="script-return-shape" key={key}><span>{t(key)}</span><code>{source}</code></div>)}
      <p className="script-context-warning">{t('app.script_no_loops_warning')}</p>
    </div>
  </details>;
}
