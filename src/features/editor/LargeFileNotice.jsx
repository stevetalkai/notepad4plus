import { desktop } from '../../platform/desktop.js';
import { Info, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import './largeFileNotice.css';

export function LargeFileNotice({ notice, onDismiss, onSuppress }) {
  if (!notice) return null;
  return <aside className="large-file-notice" role="status" data-document-id={notice.documentId}>
    <Info className="large-file-notice-icon" size={15} aria-hidden="true" />
    <div className="large-file-notice-content">
      <strong title={notice.name}>{t('app.large_file_mode_notice_title', { name: notice.name })}</strong>
      <p>{t('app.large_file_mode_notice_message')}</p>
      {/\.(log|txt)$/i.test(notice.name) && <p>{t(/\.log$/i.test(notice.name)
        ? 'app.logstudio.recommendation' : 'app.logstudio.text_file_recommendation')}{' '}
        <a href="https://apps.apple.com/app/id6756412777" onClick={event => {
          event.preventDefault();
          void desktop.openMarkdownExternalURL({ url: event.currentTarget.href });
        }}>{t('app.logstudio.app_store_link')}</a></p>}
    </div>
    <button className="large-file-notice-suppress" onClick={onSuppress}>{t('app.large_file_mode_notice_dont_show_again')}</button>
    <button className="large-file-notice-close" onClick={onDismiss}
      title={t('app.large_file_mode_notice_close_accessibility')} aria-label={t('app.large_file_mode_notice_close_accessibility')}>
      <X size={13} aria-hidden="true" />
    </button>
  </aside>;
}
