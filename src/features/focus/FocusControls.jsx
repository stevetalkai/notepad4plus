import { Minus, Plus, X } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { FocusColorMenu } from './FocusColorMenu.jsx';
import { normalizeFocusPreferences } from './focusPreferences.js';
import './focusModes.css';

export function FocusControls({ mode, preferences, onChange, onExit }) {
  if (mode === 'zen') return <div className="focus-controls focus-controls-zen">
    <button type="button" className="zen-mode-exit" onClick={onExit}
      aria-label={t('app.exit_zen_mode')} title={t('app.exit_zen_mode')}>
      <X size={13} strokeWidth={2} aria-hidden="true" />
    </button>
  </div>;
  if (mode !== 'minimal') return null;
  const prefs = normalizeFocusPreferences(preferences);
  return <div className="focus-controls minimal-mode-controls" role="toolbar" aria-label={t('app.minimal_controls')}>
    <FocusColorMenu kind="background" preferences={prefs} onChange={onChange} />
    <span className="focus-control-divider" aria-hidden="true" />
    <FocusColorMenu kind="text" preferences={prefs} onChange={onChange} />
    <span className="focus-control-divider" aria-hidden="true" />
    <button type="button" className="focus-icon-button" disabled={prefs.fontSize <= 12}
      title={t('app.minimal_mode_decrease_font')} aria-label={t('app.minimal_mode_decrease_font')}
      onClick={() => { if (prefs.fontSize > 12) onChange({ fontSize: prefs.fontSize - 1 }); }}>
      <Minus size={13} strokeWidth={2} aria-hidden="true" />
    </button>
    <span className="minimal-font-size" aria-label={t('app.font_size_value', { size: prefs.fontSize })}>{prefs.fontSize}</span>
    <button type="button" className="focus-icon-button" disabled={prefs.fontSize >= 32}
      title={t('app.minimal_mode_increase_font')} aria-label={t('app.minimal_mode_increase_font')}
      onClick={() => { if (prefs.fontSize < 32) onChange({ fontSize: prefs.fontSize + 1 }); }}>
      <Plus size={13} strokeWidth={2} aria-hidden="true" />
    </button>
    <span className="focus-control-divider" aria-hidden="true" />
    <button type="button" className="focus-icon-button" onClick={onExit}
      title={t('app.exit_minimal_mode')} aria-label={t('app.exit_minimal_mode')}>
      <X size={13} strokeWidth={2} aria-hidden="true" />
    </button>
  </div>;
}
