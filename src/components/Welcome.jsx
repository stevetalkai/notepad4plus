import { FolderOpen, Plus } from 'lucide-react';
import { t } from '../i18n/zh-Hans.js';
import { AppIcon } from './AppIcon.jsx';
import { RecentFileList } from './RecentFiles.jsx';
import './welcome.css';

export function Welcome({ onAction, onStart, shortcut, recent, recentWarning }) {
  const hasRecent = !!(recent?.length || recentWarning);
  return <div className="welcome">
    <div className={`welcome-content${hasRecent ? ' has-recent' : ''}`}>
      <div className="welcome-intro">
        <AppIcon size={86} />
        <h1>notePad<span>++++</span></h1>
        <p>{t('app.empty_hint')}</p>
        <div className="welcome-actions">
          <button className="welcome-open" onClick={() => onAction('open')}>
            <FolderOpen size={15} /><span>{t('app.open_file')}</span><kbd>{shortcut}O</kbd>
          </button>
          <button onClick={onStart}><Plus size={15} /><span>{t('app.start_editing')}</span></button>
        </div>
        <div className="welcome-shortcuts">
          <span><kbd>{shortcut}N</kbd>{t('app.shortcut_new')}</span>
          <span><kbd>{shortcut}S</kbd>{t('app.shortcut_save')}</span>
        </div>
      </div>
      {hasRecent && <section className="welcome-recent" aria-label={t('app.recent_files')}>
        <h2><button className="welcome-quick-open" onClick={() => onAction('quick-open')}>
          <span>{t('app.recent_files')}</span><kbd>{shortcut}P</kbd></button></h2>
        <RecentFileList recent={recent} warning={recentWarning}
          onOpen={(recentId) => onAction('open-recent', undefined, { recentId })} />
      </section>}
    </div>
  </div>;
}
