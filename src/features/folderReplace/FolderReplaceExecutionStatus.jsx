import { LoaderCircle } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { folderReplaceError, folderReplaceExecutionStatus } from './folderReplacePresentation.js';

export function FolderReplaceExecutionStatus({ state, actions }) {
  if (!state.executing && !state.executionResult && !state.executionError) return null;
  const result = state.executionResult, uncertain = result?.failedFiles.filter(file => file.uncertain).length ?? 0;
  return <div className="folder-replace-execution">
    {state.executionScope?.path && <p className="folder-replace-execution-scope" title={state.executionScope.path}><code>{state.executionScope.path}</code></p>}
    <div className="folder-replace-execution-state" role="status">
      {state.executing && <LoaderCircle size={11} className="workspace-spinning" aria-hidden="true" />}
      <span>{folderReplaceExecutionStatus(state)}</span>
      {state.executing && <button type="button" className="folder-replace-execution-cancel" disabled={state.cancelRequested}
        onClick={actions.cancelExecution}>{t('app.cancel')}</button>}
    </div>
    {state.executionError && <p className="folder-replace-error" role="alert">{folderReplaceError(state.executionError)}</p>}
    {!state.executing && result?.error && <p className="folder-replace-error" role="alert">{folderReplaceError(result.error)}</p>}
    {!state.executing && !!uncertain && <p className="folder-replace-error" role="alert">{t('app.workspace_replace_result_uncertain', { count: uncertain })}</p>}
    {!state.executing && result?.failedFiles.slice(0, 3).map(file => <p className="folder-replace-error" key={file.id} title={file.relativePath}>
      <code>{file.relativePath}</code>: {folderReplaceError(file.error)}</p>)}
    {!state.executing && result && !result.historySaved && <p className="folder-replace-error" role="alert">{t('app.workspace_replace_history_not_saved')}</p>}
    {!state.executing && !!state.executionRefreshErrors?.length && <p className="folder-replace-error" role="alert">
      {t('app.workspace_replace_reload_failed', { count: state.executionRefreshErrors.length })}</p>}
    {!state.executing && !!state.executionTreeErrors?.length && <p className="folder-replace-error" role="alert">{t('app.workspace_index_failed')}</p>}
  </div>;
}
