import { useState } from 'react';
import { CheckCircle, FileSearch, FileText } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { replacePreviewWindow, PREVIEW_FILE_HEIGHT } from '../folderReplace/folderReplacePresentation.js';
import { historyFileName } from './batchHistoryPresentation.js';

export function BatchHistoryFileList({ files, actions, busy, selected, expired = false, compact = false }) {
  const [scrollTop, setScrollTop] = useState(0);
  const viewport = replacePreviewWindow(files.length, scrollTop, 340);
  return <div className="batch-history-files-scroll" onScroll={event => setScrollTop(event.currentTarget.scrollTop)}>
    <div className="batch-history-files-space" style={{ height: viewport.height }}>
      {files.slice(viewport.first, viewport.end).map((file, index) => {
        const restored = file.state === 'restored' || file.restoredAtMillis !== null, Icon = restored ? CheckCircle : FileText;
        return <div key={file.id}
        className={`batch-history-file${selected === file.id ? ' selected' : ''}${restored ? ' restored' : ''}`}
        style={{ top: (viewport.first + index) * PREVIEW_FILE_HEIGHT, height: PREVIEW_FILE_HEIGHT }}>
        <Icon size={13} aria-hidden="true" /><div title={file.relativePath}><strong>{historyFileName(file.relativePath, actions.root?.path)}</strong>
          <code>{file.relativePath}</code></div>
        <button type="button" disabled={busy} title={t('app.batch_history_compare_current')}
          onClick={() => actions.compare(file.id)}><FileSearch size={10} />{!compact && t('app.batch_history_diff_button')}</button>
        {!compact && <span>{restored ? t('app.batch_history_restored') : expired ? t('app.batch_backup_expired') :
          ['uncertain', 'restoring', 'restoreUncertain'].includes(file.state) ? t('app.workspace_replace_result_uncertain', { count: 1 }) : t('app.batch_history_available')}</span>}
      </div>; })}
    </div>
  </div>;
}
