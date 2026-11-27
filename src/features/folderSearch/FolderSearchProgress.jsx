import { t } from '../../i18n/zh-Hans.js';
import { folderSearchStatus } from './folderSearchPresentation.js';

export function FolderSearchProgress({ state, actions }) {
  const update = state.update, result = update?.result;
  return <div className="folder-search-progress" role="status" aria-live="polite">
    {update && <><span>{t('app.folder_search_progress', { scanned: update.scannedFiles, files: result.fileCount, skipped: result.skippedFileCount })}</span>
      {result.skippedFileCount > result.skippedFiles.length && <span>{t('app.folder_search_skipped_sample', { count: result.skippedFiles.length })}</span>}</>}
    <div><span>{t(folderSearchStatus(state))}</span>
      {state.running ? <button type="button" onClick={actions.cancel}>{t('app.cancel')}</button>
        : state.canResume && <button type="button" onClick={actions.resume}>{t('app.folder_search_continue')}</button>}</div>
  </div>;
}
