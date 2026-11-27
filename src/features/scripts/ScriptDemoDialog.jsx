import { useEffect, useRef } from 'react';
import { ArrowRight, LoaderCircle, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { useDialogDrag } from '../dialogs/useDialogDrag.js';
import { ScriptPluginBadge } from './ScriptPluginBadge.jsx';
import { ScriptDemoTextPane } from './scriptDemoTextPane.jsx';
import { ScriptDemoDetailHeader, ScriptDemoDetails } from './scriptDemoDetails.jsx';
import { installScriptDemoClipboard } from './scriptDemoClipboard.js';
import './scriptDemo.css';

export function ScriptDemoDialog({ state, actions, clipboardPlatform }) {
  return state?.open && state.plugin && state.scenario
    ? <OpenScriptDemo state={state} actions={actions} clipboardPlatform={clipboardPlatform} /> : null;
}

const modeKey = { analyze: 'app.analyze', transform: 'app.transform', hybrid: 'app.analyze_plus_transform' };

function OpenScriptDemo({ state, actions, clipboardPlatform }) {
  const ref = useRef(null), drag = useDialogDrag(ref);
  const latestFail = useRef(actions.fail);
  latestFail.current = actions.fail;
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal(); dialog.querySelector('[data-default-focus]')?.focus();
    return () => dialog.close();
  }, []);
  useEffect(() => installScriptDemoClipboard(ref.current, clipboardPlatform, error => latestFail.current?.(error)), [clipboardPlatform]);
  const result = state.result;
  const subtitle = !result ? t('app.script_demo_not_run') : result.error ? t('app.script_demo_failed')
    : result.executionResult ? t(modeKey[result.executionResult.mode]) : t('app.script_demo_completed');
  return <dialog ref={ref} className="app-dialog script-demo-dialog" aria-labelledby="script-demo-title"
    onCancel={event => { event.preventDefault(); actions.close(); }} onKeyDown={event => {
      if (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) {
        if (event.key === 'Escape') event.preventDefault();
        return;
      }
      if (event.key === 'Enter' && !event.defaultPrevented && !event.ctrlKey && !event.metaKey
        && !event.shiftKey && !event.altKey && !event.target.closest('button')) {
        event.preventDefault(); actions.close();
      }
    }}>
    <header className="script-demo-heading" onPointerDown={drag.onPointerDown} onDoubleClick={drag.onDoubleClick}>
      <ScriptPluginBadge plugin={state.plugin} size={20} />
      <div className="script-demo-heading-text"><h2 id="script-demo-title">{t('app.script_demo_title')}</h2>
        <div><strong>{state.plugin.name}</strong><span>{state.scenario.fileName}</span></div></div>
      {state.busy && <LoaderCircle className="script-demo-spinner" size={15} aria-label={t('app.script_demo_running')} />}
      <button type="button" className="script-demo-run-again" disabled={!!state.busy || !!state.openingSample}
        onClick={() => { if (!state.busy && !state.openingSample) actions.run(); }}>{t('app.script_demo_run_again')}</button>
      <button type="button" className="script-demo-heading-close" title={t('app.close')} aria-label={t('app.close')}
        onClick={actions.close}><X size={14} /></button>
    </header>
    <div className="script-demo-sample-flow">
      <ScriptDemoTextPane title={t('app.script_demo_original_text')} subtitle={t('app.script_demo_loaded_sample')}
        text={state.scenario.inputText} onCopy={actions.copyOriginal} onError={actions.fail} clipboardPlatform={clipboardPlatform} />
      <ArrowRight className="script-demo-flow-arrow" size={20} aria-hidden="true" />
      <ScriptDemoTextPane title={t('app.script_demo_result_text')} subtitle={subtitle} text={result?.outputText ?? ''}
        placeholder={t(state.busy ? 'app.script_demo_running' : 'app.script_demo_waiting')}
        onCopy={actions.copyOutput} onError={actions.fail} clipboardPlatform={clipboardPlatform} />
    </div>
    <ScriptDemoDetailHeader state={state} actions={actions} />
    <ScriptDemoDetails state={state} />
    <footer className="script-demo-footer dialog-actions"><p>{t('app.script_demo_safe_note')}</p>
      <button type="button" disabled={!!state.busy || !!state.openingSample}
        onClick={() => { if (!state.busy && !state.openingSample) actions.openSample(); }}>{t('app.script_demo_open_sample')}</button>
      <button type="button" data-default-focus onClick={actions.close}>{t('app.close')}</button>
    </footer>
  </dialog>;
}
