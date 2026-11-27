import { t } from '../../i18n/zh-Hans.js';
import { LINE_MARKER_STYLES } from '../annotations/lineMarkerStyles.js';
import { Popover } from '../../components/Popover.jsx';
import './annotationOverlays.css';

export function AnnotationStatusMenu({ markers = [], onAction, busy }) {
  const count = style => markers.filter(item => !style || item.styleId === style).length;
  return <Popover className="status-popover" disabled={busy} label={`${t('app.line_markers')} ${markers.length}`}>
    {close => <div role="menu">
      <button role="menuitem" onClick={() => { close(); onAction('line-markers'); }}>{t('app.line_markers_all')} ({count()})</button>
      {LINE_MARKER_STYLES.map(style => <button key={style.id} role="menuitem" onClick={() => { close(); onAction('line-markers', undefined, { styleId: style.id }); }}
        disabled={!count(style.id)}><span className="annotation-status-ball" style={{ background: style.hex }} />
        {t(style.nameKey)} ({count(style.id)})</button>)}
    </div>}
  </Popover>;
}
