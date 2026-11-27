import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { AppIcon } from '../../components/AppIcon.jsx';
import './fileNavigation.css';

export function FileNavigationHeader({ busy, canNavigateBack, canNavigateForward, onAction, shortcut, sidebarWidth }) {
  return <header className="file-navigation-header" style={{ '--navigation-brand-width': sidebarWidth ? `${sidebarWidth}px` : undefined }}>
    <div className="file-navigation-brand"><AppIcon size={27} /><span>notePad++++</span></div>
    <div className="file-navigation-tools">
      <div className="file-navigation-arrows">
        <button aria-label={t('app.nav_previous_file')} title={t('app.nav_previous_file')}
          disabled={busy || !canNavigateBack} onClick={() => onAction('navigate-back')}><ChevronLeft size={16} /></button>
        <button aria-label={t('app.nav_next_file')} title={t('app.nav_next_file')}
          disabled={busy || !canNavigateForward} onClick={() => onAction('navigate-forward')}><ChevronRight size={16} /></button>
      </div>
      <button className="file-navigation-quick-open" aria-label={t('app.quick_open')} title={t('app.quick_open')}
        disabled={busy} onClick={() => onAction('quick-open')}>
        <Search size={14} /><span>{t('app.quick_open')}</span><kbd>{shortcut}P</kbd>
      </button>
    </div>
  </header>;
}
