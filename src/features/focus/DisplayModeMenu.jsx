import { AlignLeft, Check, ChevronDown, Leaf, PanelsTopLeft } from 'lucide-react';
import { Popover } from '../../components/Popover.jsx';
import { PackIcon } from '../icons/PackIcon.jsx';
import { t } from '../../i18n/zh-Hans.js';
import './focusModes.css';

const choices = [
  { id: 'normal', key: 'app.normal_mode', Icon: PanelsTopLeft },
  { id: 'zen', key: 'app.zen_mode', Icon: Leaf },
  { id: 'minimal', key: 'app.minimal_mode', Icon: AlignLeft },
];

export function DisplayModeMenu({ mode = 'normal', onSelect, busy = false }) {
  return <Popover className={`display-mode-menu${mode !== 'normal' ? ' is-active' : ''}`} disabled={busy}
    label={<span className="display-mode-button" title={t('app.mode_switch')}>
      <PackIcon iconKey="mode-switch" size={22} symbolSize={14} Fallback={PanelsTopLeft} />
      <span>{t('app.mode_switch')}</span><ChevronDown size={8} strokeWidth={2.5} aria-hidden="true" />
    </span>}>
    {(close) => <div role="menu" aria-label={t('app.mode_switch')}>
      <p className="display-mode-heading">{t('app.mode_switch')}</p>
      <div className="display-mode-divider" role="separator" />
      <div className="display-mode-options">
        {choices.map(({ id, key, Icon }) => <button type="button" key={id} className="display-mode-option"
          role="menuitemradio" aria-checked={mode === id} data-display-mode={id} disabled={busy}
          onClick={() => { if (!busy) { close(); onSelect(id); } }}>
          <span className="display-mode-option-icon" aria-hidden="true"><Icon size={11} strokeWidth={1.7} /></span>
          <span>{t(key)}</span>{mode === id && <Check className="display-mode-check" size={10} strokeWidth={2.5} aria-hidden="true" />}
        </button>)}
      </div>
    </div>}
  </Popover>;
}
