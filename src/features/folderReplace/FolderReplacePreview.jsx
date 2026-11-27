import { useEffect, useLayoutEffect, useRef } from 'react';
import { ArrowRight, CircleX, Eye, LoaderCircle, Replace, ShieldCheck } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { useDialogDrag } from '../dialogs/useDialogDrag.js';
import { FolderSearchSkippedFiles } from '../folderSearch/FolderSearchSkippedFiles.jsx';
import { FolderReplaceFileList } from './FolderReplaceFileList.jsx';
import { canConfirmFolderReplace, folderReplaceError, folderReplaceStatus, isReplacePreviewCloseKey } from './folderReplacePresentation.js';
import { historyRestore } from '../batchHistory/historyRestore.js';
import './folderReplace.css';

export function FolderReplacePreview({ state, actions }) {
  return state.open && state.request ? <OpenPreview state={state} actions={actions} /> : null;
}

function OpenPreview({ state, actions }) {
  const ref = useRef(null), latest = useRef(actions); latest.current = actions;
  const drag = useDialogDrag(ref), visible = !state.temporarilyHidden;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (visible && !dialog.open) dialog.showModal();
    else if (!visible && dialog.open) dialog.close();
  }, [visible]);
  useEffect(() => {
    const dialog = ref.current, window = dialog.ownerDocument.defaultView;
    const keydown = event => {
      if (!dialog.open || !isReplacePreviewCloseKey(event)) return;
      // Another native/web modal owns its own closing keys while this preview is hidden.
      const otherModal = [...dialog.ownerDocument.querySelectorAll('dialog[open]')]
        .some(other => other !== dialog && other.matches(':modal'));
      if (otherModal) return;
      event.preventDefault(); event.stopPropagation(); latest.current.closePreview();
    };
    window.addEventListener('keydown', keydown, true);
    return () => { window.removeEventListener('keydown', keydown, true); if (dialog.open) dialog.close(); };
  }, []);
  const request = state.request, update = state.update, active = state.starting || state.running;
  const error = folderReplaceError(state.error), status = folderReplaceStatus(state);
  return <dialog ref={ref} className="app-dialog folder-replace-preview" aria-modal="true"
    aria-labelledby="folder-replace-preview-title" onCancel={event => { event.preventDefault(); actions.closePreview(); }}>
    <header {...drag} className="folder-replace-preview-header">
      <span className="folder-replace-preview-badge"><Replace size={15} aria-hidden="true" /></span>
      <div className="folder-replace-preview-heading"><h2 id="folder-replace-preview-title">
        {t('app.workspace_replace_preview_title', { count: update?.totalMatches ?? 0 })}</h2>
        <div className="folder-replace-query"><code title={request.search.query}>{request.search.query}</code>
          <ArrowRight size={9} aria-hidden="true" /><code className={!request.replacement ? 'empty' : ''} title={request.replacement}>
            {request.replacement || t('app.workspace_replace_preview_empty')}</code></div>
        <p className="folder-replace-scope" title={state.scope?.path}>{state.scope?.path}</p>
      </div>
      <span className="folder-replace-file-count">{t('app.workspace_search_in_files_placeholder', { count: update?.fileCount ?? 0 })}</span>
      <button type="button" className="folder-replace-close" onClick={actions.closePreview} aria-label={t('app.dismiss_dialog')}
        title={`${t('app.close')} · Esc`}><CircleX size={16} /></button>
    </header>
    {update?.files.length > 0 ? <FolderReplaceFileList key={state.previewId} files={update.files} />
      : <div className="folder-replace-empty">{active ? <LoaderCircle size={20} className="workspace-spinning" aria-hidden="true" />
        : <Eye size={22} aria-hidden="true" />}<span>{status}</span></div>}
    <div className="folder-replace-preview-status" role="status">
      {active && <LoaderCircle size={11} className="workspace-spinning" aria-hidden="true" />}
      <span>{status}</span>
      {update && <span>{t('app.folder_search_progress', { scanned: update.scannedFiles, files: update.fileCount, skipped: update.skippedFileCount })}</span>}
    </div>
    {error && <div className="folder-replace-preview-error" role="alert">{error}</div>}
    <FolderSearchSkippedFiles result={update} />
    <footer className="folder-replace-preview-footer"><ShieldCheck size={11} aria-hidden="true" />
      <span>{t('app.workspace_replace_preview_backup_hint')}
        {!historyRestore() && <small>{t('app.workspace_replace_restore_notice')}</small>}</span>
      <button type="button" onClick={active ? actions.cancel : actions.closePreview}>{t('app.cancel')}</button>
      {canConfirmFolderReplace(state) && <button type="button" className="folder-replace-confirm" autoFocus onClick={actions.confirm}>
        <Replace size={11} aria-hidden="true" />{t('app.workspace_replace_preview_confirm')}</button>}
    </footer>
  </dialog>;
}
