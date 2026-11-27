import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { SideBySideDiff } from '../textDiff/SideBySideDiff.jsx';
import { useDialogDrag } from '../dialogs/useDialogDrag.js';
import './scriptPanel.css';

export function ScriptDiffPreview({ state, actions, appearance, clipboardPlatform }) {
  return state.preview ? <OpenScriptDiffPreview state={state} actions={actions} appearance={appearance}
    clipboardPlatform={clipboardPlatform} /> : null;
}

function OpenScriptDiffPreview({ state, actions, appearance, clipboardPlatform }) {
  const ref = useRef(null), drag = useDialogDrag(ref);
  const preview = state.preview;
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal(); dialog.querySelector('[data-default-focus]')?.focus();
    return () => dialog.close();
  }, []);
  const error = state.error?.localizationKey ? t(state.error.localizationKey, state.error.params)
    : state.error ? errorMessage(state.error) : null;
  return <dialog ref={ref} className="app-dialog script-diff-preview" aria-labelledby="script-diff-title"
    onCancel={event => { event.preventDefault(); actions.closePreview(); }}>
    <header className="dialog-heading" onPointerDown={drag.onPointerDown} onDoubleClick={drag.onDoubleClick}>
      <h2 id="script-diff-title">{t('app.script_change_preview')}</h2>
      <button onClick={actions.closePreview} title={t('app.dismiss_dialog')} aria-label={t('app.dismiss_dialog')}><X size={15} /></button>
    </header>
    <div className="script-diff-name"><span>{t('app.script')}:</span><strong>{preview.scriptName ?? preview.name}</strong></div>
    {!preview.valid && <p className="script-diff-stale" role="status">{t('app.script_result_stale')}</p>}
    {error && <p className="script-panel-error" role="alert">{error}</p>}
    <div className="script-diff-summary" aria-label={t('app.changed_lines_placeholder', { count: preview.diffSummary.changedLines })}>
      <span className="script-diff-count added">{t('app.added')} {preview.diffSummary.addedLines}</span>
      <span className="script-diff-count removed">{t('app.removed')} {preview.diffSummary.removedLines}</span>
      <span className="script-diff-count unchanged">{t('app.unchanged')} {preview.diffSummary.unchangedLines}</span>
      <span className="script-diff-total">{t('app.changed_lines_placeholder', { count: preview.diffSummary.changedLines })}</span>
    </div>
    <SideBySideDiff rows={preview.diffRows} pairedRows={preview.sideBySideRows} t={t}
      clipboardPlatform={clipboardPlatform} onClipboardError={actions.fail} />
    <footer className="dialog-actions"><p className="script-diff-hint">{t('app.changes_will_be_written_back_only_after_confirmation')}</p>
      <button data-default-focus={!preview.valid || state.applying ? true : undefined} onClick={actions.closePreview}>{t('app.cancel')}</button>
      <button className="primary-button" data-default-focus={preview.valid && !state.applying ? true : undefined}
        disabled={!preview.valid || state.busy || state.applying} onClick={actions.applyPreview}>{t('app.apply_to_document')}</button>
    </footer>
  </dialog>;
}
