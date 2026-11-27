import { useState } from 'react';
import { ChevronDown, ChevronRight, FileText, TriangleAlert } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { folderSearchBytes, folderSearchError } from './folderSearchPresentation.js';

export function FolderSearchSkippedFiles({ result }) {
  const [expanded, setExpanded] = useState(false);
  if (!result?.skippedFiles.length) return null;
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return <div className="folder-search-skipped">
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      <Chevron size={10} aria-hidden="true" /><TriangleAlert size={11} aria-hidden="true" />
      {t('app.folder_search_skipped_count', { count: result.skippedFileCount })}</button>
    {expanded && <div className="folder-search-skipped-list">{result.skippedFiles.map(file => <div key={file.id} className="folder-search-skipped-file">
      <FileText size={11} aria-hidden="true" /><div><div><strong title={file.fileName}>{file.fileName}</strong><code>{folderSearchBytes(file.sizeBytes)}</code></div>
        <span>{file.error ? folderSearchError(file.error) : t('app.folder_search_file_too_large', {
          size: folderSearchBytes(file.sizeBytes), limit: folderSearchBytes(file.limitBytes),
        })}</span><code title={file.path}>{file.path}</code></div>
    </div>)}</div>}
  </div>;
}
