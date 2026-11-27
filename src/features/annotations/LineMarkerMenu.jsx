import { Check } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { LINE_MARKER_STYLES } from './lineMarkerStyles.js';
import './annotations.css';

// Same gutter actions and six-colour order as main.
export function LineMarkerMenu({ hasBookmark = false, markerStyleId = null,
  onToggleBookmark, onSelect, onRemove }) {
  return <div className="annotation-gutter-actions" role="menu">
    <button role="menuitem" onClick={onToggleBookmark}>{t(hasBookmark ? 'app.remove_bookmark' : 'app.add_bookmark')}</button>
    {markerStyleId && <button role="menuitem" onClick={onRemove}>{t('app.remove_line_marker')}</button>}
    <div className="annotation-menu-separator" />
    <div className="annotation-menu-label">{t('app.line_markers')}</div>
    {LINE_MARKER_STYLES.map((style) =>
      <button key={style.id} role="menuitemradio" aria-checked={markerStyleId === style.id}
        onClick={() => onSelect?.(style.id)}>
        <span className="annotation-marker-ball" style={{ '--marker-color': style.hex, '--marker-dark': style.darkHex }} />
        <span>{t(style.nameKey)}</span>{markerStyleId === style.id && <Check size={12} />}
      </button>)}
  </div>;
}
