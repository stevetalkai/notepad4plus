import { Clipboard, Columns2, Copy, Rows2, SaveAll, X } from 'lucide-react';
import { Popover } from './Popover.jsx';
import { t } from '../i18n/zh-Hans.js';
import '../styles/comparisonMenu.css';
import { PackIcon } from '../features/icons/PackIcon.jsx';

export function CompareMenu({ active, documents, onAction, busy, comparison, mode }) {
  if (comparison) return <>
    <button className="toolbar-button color-edit" disabled={busy} onClick={() => onAction('compare-mode')}
      title={t(mode === 'inline' ? 'app.compare_side_by_side' : 'app.compare_inline')}
      aria-label={t(mode === 'inline' ? 'app.compare_side_by_side' : 'app.compare_inline')}>
      <PackIcon iconKey="diff" Fallback={mode === 'inline' ? Columns2 : Rows2} size={22} symbolSize={14} />
      <span>{t(mode === 'inline' ? 'app.compare_side_by_side' : 'app.compare_inline')}</span>
    </button>
    <button className="toolbar-button color-edit" disabled={busy} onClick={() => onAction('compare-close')}
      title={t('app.compare_close')} aria-label={t('app.compare_close')}><X size={14} /><span>{t('app.compare_close')}</span></button>
  </>;
  const candidates = documents.filter((document) => document.id !== active?.id);
  return <Popover className="compare-menu" disabled={busy || !active}
    label={<span className="toolbar-button color-edit"><PackIcon iconKey="diff" Fallback={Columns2} size={22} symbolSize={14} /><span>{t('app.compare')}</span></span>}>
    {(close) => <div className="compare-menu-content" role="menu" aria-label={t('app.compare')}>
      <p className="compare-menu-heading">{t('app.compare')}</p>
      <div className="compare-menu-divider" role="separator" />
      <div className="compare-menu-actions">
        <button className="compare-menu-action" role="menuitem" disabled={busy || !active?.dirty || active?.saving}
          onClick={() => { close(); onAction('compare-saved'); }}>
          <SaveAll size={14} strokeWidth={1.7} /><span>{t('app.compare_with_saved')}</span>
        </button>
        <button className="compare-menu-action" role="menuitem" disabled={busy || !active || active.saving}
          onClick={() => { close(); onAction('compare-clipboard'); }}>
          <Clipboard size={14} strokeWidth={1.7} /><span>{t('app.compare_with_clipboard')}</span>
        </button>
      </div>
      <div className="compare-menu-divider" role="separator" />
      <p className="menu-section">{t('app.compare_with_tab')}</p>
      <div className="compare-menu-candidates">
        {candidates.length ? candidates.map((document) => <button className="compare-menu-action" role="menuitem" key={document.id}
          title={document.path ?? document.name} onClick={() => { close(); onAction('compare-tab', document.id); }}>
          <Copy size={14} strokeWidth={1.7} /><span>{document.name}</span>
        </button>) : <p className="menu-hint">{t('app.compare_no_other_tab')}</p>}
      </div>
    </div>}
  </Popover>;
}
