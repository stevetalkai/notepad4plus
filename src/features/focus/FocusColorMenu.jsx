import { useEffect, useId, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { Popover } from '../../components/Popover.jsx';
import { t } from '../../i18n/zh-Hans.js';
import { MINIMAL_BACKGROUNDS, MINIMAL_TEXT_COLORS, minimalColors,
  normalizeFocusPreferences, normalizeMinimalHex } from './focusPreferences.js';
import './focusModes.css';

export function FocusColorMenu({ kind, preferences, onChange }) {
  const background = kind === 'background';
  const prefs = normalizeFocusPreferences(preferences);
  const options = background ? MINIMAL_BACKGROUNDS : MINIMAL_TEXT_COLORS;
  const selectedId = background ? prefs.backgroundId : prefs.textColorId;
  const usesCustom = background ? prefs.usesCustomBackground : prefs.usesCustomTextColor;
  const colors = minimalColors(prefs);
  const currentHex = background ? colors.background : colors.foreground;
  const label = t(background ? 'app.minimal_mode_background' : 'app.minimal_mode_text_color');
  const customLabel = t(background ? 'app.minimal_mode_custom_background' : 'app.minimal_mode_custom_text_color');
  const [draft, setDraft] = useState(currentHex);
  const id = useId();
  const valid = normalizeMinimalHex(draft) !== null;
  useEffect(() => { setDraft(currentHex); }, [currentHex, usesCustom]);

  const chooseCustom = value => {
    setDraft(value);
    const hex = normalizeMinimalHex(value);
    if (!hex) return;
    onChange(background ? { customBackground: hex, usesCustomBackground: true }
      : { customTextColor: hex, usesCustomTextColor: true });
  };

  return <Popover className="focus-color-menu" label={<span className="focus-color-trigger" title={label}>
    <span className="focus-control-label">{label}</span>
    <span aria-hidden="true" className={background ? 'focus-background-swatch' : 'focus-text-swatch'}
      style={background ? { background: currentHex } : { color: currentHex }}>{background ? null : 'A'}</span>
    <ChevronDown size={8} aria-hidden="true" />
  </span>}>
    {(close) => <div className="focus-color-menu-content" data-focus-color-kind={kind}>
      <p className="focus-color-heading">{label}</p>
      <div className="focus-color-presets" role="group" aria-label={label}>
        {options.map(option => {
          const selected = !usesCustom && selectedId === option.id;
          const name = t(`app.minimal_${background ? 'background' : 'text'}_${option.id === 'warmGray' ? 'warm_gray' : option.id}`);
          return <button type="button" key={option.id} className="focus-color-preset" title={name}
            aria-label={`${label}: ${name}`} aria-pressed={selected} data-focus-preset={option.id}
            onClick={() => {
              setDraft(option.hex);
              onChange(background ? { backgroundId: option.id, usesCustomBackground: false }
                : { textColorId: option.id, usesCustomTextColor: false });
              close();
            }}>
            <span className={background ? 'focus-background-swatch' : 'focus-text-swatch'} aria-hidden="true"
              style={background ? { background: option.hex } : { color: option.hex }}>{background ? null : 'A'}</span>
            {background && selected && <Check className="focus-color-check" size={8} strokeWidth={2.5} aria-hidden="true" />}
          </button>;
        })}
      </div>
      <label className="focus-custom-color"><span>{customLabel}</span>
        <input type="color" value={currentHex} aria-label={customLabel} onChange={event => chooseCustom(event.target.value)} />
      </label>
      <label className="focus-hex-label" htmlFor={`${id}-hex`}>{t('app.minimal_color_hex')}</label>
      <input id={`${id}-hex`} className="focus-hex-input" type="text" value={draft} spellCheck={false}
        autoComplete="off" aria-invalid={!valid} aria-describedby={`${id}-status`}
        onChange={event => chooseCustom(event.target.value)} />
      <p id={`${id}-status`} className={`focus-color-feedback${valid ? '' : ' is-invalid'}`} role="status">
        {t(valid ? 'app.minimal_color_valid' : 'app.minimal_color_invalid')}
      </p>
    </div>}
  </Popover>;
}
