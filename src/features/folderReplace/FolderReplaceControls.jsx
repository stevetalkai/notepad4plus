import { LoaderCircle, Replace } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { folderReplaceError, folderReplaceStatus } from './folderReplacePresentation.js';
import { FolderReplaceExecutionStatus } from './FolderReplaceExecutionStatus.jsx';
import './folderReplace.css';

export function FolderReplaceControls({ state, actions }) {
  const disabled = state.disabled || state.multi || state.starting || state.executing;
  const title = t(state.multi ? 'app.search_multi_keyword_replace_disabled' : 'app.workspace_replace_preview_action');
  const message = folderReplaceError(state.error) || folderReplaceStatus(state);
  return <div className="folder-replace-controls">
    <form onSubmit={event => { event.preventDefault(); actions.start(); }}>
      <input value={state.replacement} onChange={event => actions.setReplacement(event.target.value)} disabled={disabled}
        placeholder={t('app.workspace_replace_placeholder')} aria-label={t('app.workspace_replace_placeholder')}
        spellCheck={false} autoComplete="off" title={state.multi ? title : undefined} onKeyDown={event => {
          if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.isComposing || event.keyCode === 229)) event.preventDefault();
        }} />
      <button type="submit" disabled={disabled} title={title} aria-label={title}>
        {state.starting ? <LoaderCircle size={11} className="workspace-spinning" aria-hidden="true" />
          : <Replace size={11} aria-hidden="true" />}</button>
    </form>
    {message && <p className={state.error ? 'folder-replace-error' : ''} role={state.error ? 'alert' : 'status'} title={message}>{message}</p>}
    <FolderReplaceExecutionStatus state={state} actions={actions} />
  </div>;
}
