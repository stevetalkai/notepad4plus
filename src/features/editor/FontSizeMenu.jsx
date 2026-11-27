import { Popover } from '../../components/Popover.jsx';
import { t } from '../../i18n/zh-Hans.js';

export function FontSizeMenu({ size = 14, busy, onAction }) {
  const choose = (close, size) => { close(); onAction('font-size', undefined, { size }); };
  return <Popover label={t('app.font_size_value', { size })} disabled={busy}>
    {(close) => <div role="menu" aria-label={t('app.font_size')}>
      <p className="menu-section">{t('app.font_size')}</p>
      {Array.from({ length: 19 }, (_, index) => index + 10).map((value) => <button role="menuitemradio"
        key={value} aria-checked={size === value} onClick={() => choose(close, value)}>{t('app.font_size_value', { size: value })}</button>)}
      <p className="menu-section" />
      <button role="menuitem" onClick={() => choose(close, 14)}>{t('app.reset_font_size')}</button>
    </div>}
  </Popover>;
}
