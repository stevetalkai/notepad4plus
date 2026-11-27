import { useEffect, useRef, useState } from 'react';
import { FileSearch } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { PREVIEW_FILE_HEIGHT, replacePreviewWindow } from './folderReplacePresentation.js';

export function FolderReplaceFileList({ files }) {
  const ref = useRef(null), [viewport, setViewport] = useState({ scrollTop: 0, height: 360 });
  useEffect(() => {
    const node = ref.current, window = node.ownerDocument.defaultView;
    const measure = () => setViewport(value => ({ ...value, height: node.clientHeight }));
    const observer = window.ResizeObserver ? new window.ResizeObserver(measure) : null;
    observer?.observe(node); measure(); return () => observer?.disconnect();
  }, []);
  const range = replacePreviewWindow(files.length, viewport.scrollTop, viewport.height);
  return <div ref={ref} className="folder-replace-file-list" role="list" onScroll={event => {
    setViewport(value => ({ ...value, scrollTop: event.currentTarget.scrollTop }));
  }}><div className="folder-replace-file-space" style={{ height: range.height }}>
    {files.slice(range.first, range.end).map((file, offset) => {
      const index = range.first + offset;
      return <div key={file.id} className={`folder-replace-file${index % 2 ? ' alternate' : ''}`} role="listitem"
        aria-posinset={index + 1} aria-setsize={files.length} style={{ top: index * PREVIEW_FILE_HEIGHT }}>
        <span className="folder-replace-file-number">{index + 1}</span><FileSearch size={11} aria-hidden="true" />
        <div className="folder-replace-file-name"><strong title={file.fileName}>{file.fileName}</strong>
          <code title={file.path}>{file.relativePath}</code></div>
        <span className="folder-replace-file-count">{t('app.workspace_replace_preview_match_count', { count: file.matchCount })}</span>
      </div>;
    })}
  </div></div>;
}
