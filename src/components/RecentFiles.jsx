import { ChevronDown } from 'lucide-react';
import { t } from '../i18n/zh-Hans.js';
import { DocumentIcon } from './DocumentIcon.jsx';
import { Popover } from './Popover.jsx';

export function RecentFileList({ recent = [], warning, onOpen, onClear }) {
  return <div className="recent-files">
    {warning && <p className="menu-hint" title={warning}>{t('app.recent_warning')}</p>}
    {!recent.length && <p className="menu-hint">{t('app.no_recent_files')}</p>}
    {recent.map((file) => <button className="recent-file" key={file.id} onClick={() => onOpen(file.id)} title={file.path}>
      <DocumentIcon name={file.name} size={17} />
      <span className="recent-file-caption"><span>{file.name}</span><small>{file.path}</small></span>
    </button>)}
    {onClear && <button className="clear-recent" disabled={!recent.length && !warning} onClick={onClear}>{t('app.clear_recent_files')}</button>}
  </div>;
}

export function RecentFilesMenu({ recent, warning, onAction, busy }) {
  return <Popover className="recent-menu" label={<ChevronDown size={10} aria-label={t('app.recent_files')} />} disabled={busy}>
    {(close) => <><p className="menu-section">{t('app.recent_files')}</p>
      <RecentFileList recent={recent} warning={warning}
        onOpen={(recentId) => { close(); onAction('open-recent', undefined, { recentId }); }}
        onClear={() => { close(); onAction('clear-recent'); }} />
    </>}
  </Popover>;
}
