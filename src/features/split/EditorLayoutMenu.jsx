import { useEffect, useRef } from 'react';
import { Columns2, Rows2, Grid2X2, Square } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';

export function EditorLayoutMenu({ layout = 'single', onAction, busy }) {
  const ref = useRef(null);
  useEffect(() => {
    const close = event => { if (!ref.current?.contains(event.target)) ref.current?.removeAttribute('open'); };
    const escape = event => { if (event.key === 'Escape') ref.current?.removeAttribute('open'); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, []);
  return <details className="editor-layout-menu" ref={ref}>
    <summary aria-label={t('app.editor_layout')} title={t('app.editor_layout')} onClick={event => { if (busy) event.preventDefault(); }}><Grid2X2 size={18} /></summary>
    <div className="editor-layout-options">
      {[[Square, 'single'], [Columns2, 'columns'], [Rows2, 'rows'], [Grid2X2, 'grid']].map(([Icon, value]) =>
        <button key={value} disabled={busy} aria-pressed={layout === value} onClick={() => {
          ref.current.removeAttribute('open'); onAction(`layout-${value}`);
        }}><Icon size={18} />{t(`app.editor_layout_${value}`)}</button>)}
    </div>
  </details>;
}
