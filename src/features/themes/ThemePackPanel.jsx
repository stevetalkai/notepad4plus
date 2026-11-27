import { CheckCircle2, Sparkles } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { badgedLabel, guardAllows } from '../../extensions.js';
import { themePacks } from './themePacks.js';
import { rgbCss } from './themeSelection.js';
import './themePacks.css';

function ThemePreview({ pack }) {
  const colors = pack.colors;
  const token = (kind, text, opacity = 1) => <span style={{ color: rgbCss(kind, opacity) }}>{text}</span>;
  return <div className="theme-card-preview" aria-hidden="true"
    style={{ background: rgbCss(pack.previewDarkBg), color: rgbCss(pack.previewDarkFg, .8) }}>
    <div>{token(colors.editGroup, 'func ')}{token(colors.fileGroup, 'greet')}{'(name: '}{token(colors.statusLanguage, 'String')}{') {'}</div>
    <div>{'  '}{token(colors.editGroup, 'let ')}{token(colors.scriptGroup, 'msg', .9)}{' = '}{token(colors.tabGroup, '"Hello, \\(name)"')}</div>
    <div>{'  '}{token(colors.fileGroup, 'print')}{'('}{token(colors.scriptGroup, 'msg', .9)}{')'}</div>
  </div>;
}

// A pack card. An extension that replaces this panel (`themePackPanel`) reuses
// it and puts its own controls under the card as children.
export function ThemeCard({ pack, selected, onSelect, children }) {
  const Icon = pack.Icon ?? Sparkles;
  return <div className="theme-card-cell">
    <button type="button" className="theme-card" aria-pressed={selected} aria-label={pack.name}
      data-theme-pack={pack.id} title={pack.name}
      style={{ '--theme-card-accent': rgbCss(pack.colors.fileGroup) }} onClick={() => guardAllows(pack) && onSelect(pack.id)}>
      <div className="theme-card-swatch" aria-hidden="true">{Object.entries(pack.colors).map(([key, rgb]) => <span key={key} style={{ background: rgbCss(rgb) }} />)}</div>
      <ThemePreview pack={pack} />
      <div className="theme-card-name"><Icon size={12} /><span>{badgedLabel(pack, pack.name)}</span>
        {selected && <CheckCircle2 className="theme-card-check" size={12} />}</div>
    </button>
    {children}
  </div>;
}

export function ThemePackPanel({ selectedId, onSelect }) {
  return <section className="theme-pack-panel" aria-labelledby="theme-pack-heading">
    <div className="theme-library-heading"><h3 id="theme-pack-heading">{t('app.choose_theme_pack')}</h3></div>
    <div className="theme-pack-grid">{themePacks().map(pack =>
      <ThemeCard key={pack.id} pack={pack} selected={pack.id === selectedId} onSelect={onSelect} />)}</div>
  </section>;
}
