import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { t } from '../../i18n/zh-Hans.js';
import { markerFilterScrollState, markerFilterPagePosition } from './markerFilterScroll.js';

export function MarkerFilterScroller({ children }) {
  const viewport = useRef(null), content = useRef(null), refresh = useRef(null);
  const [arrows, setArrows] = useState({ canScrollLeft: false, canScrollRight: false });
  useEffect(() => {
    const node = viewport.current, window = node.ownerDocument.defaultView;
    const measure = () => {
      const { canScrollLeft, canScrollRight } = markerFilterScrollState(node);
      setArrows((previous) => previous.canScrollLeft === canScrollLeft && previous.canScrollRight === canScrollRight
        ? previous : { canScrollLeft, canScrollRight });
    };
    refresh.current = measure;
    const observer = window.ResizeObserver ? new window.ResizeObserver(measure) : null;
    observer?.observe(node); observer?.observe(content.current);
    node.addEventListener('scroll', measure);
    window.addEventListener('resize', measure);
    measure();
    return () => {
      refresh.current = null; observer?.disconnect();
      node.removeEventListener('scroll', measure); window.removeEventListener('resize', measure);
    };
  }, []);
  // Covers translations changing when ResizeObserver is unavailable.
  useLayoutEffect(() => { refresh.current?.(); }, [children]);
  const page = (direction) => {
    const node = viewport.current;
    node.scrollTo({ left: markerFilterPagePosition(node, direction), behavior: 'smooth' });
  };
  return <div className="annotation-panel-tools annotation-marker-filters">
    <div className="annotation-filter-viewport" ref={viewport}>
      <div className="annotation-filter-content" ref={content}>{children}</div>
    </div>
    {arrows.canScrollLeft && <button className="annotation-filter-arrow is-left" onClick={() => page('left')}
      aria-label={t('app.line_marker_filters_scroll_left')} title={t('app.line_marker_filters_scroll_left')}><ChevronLeft size={11} /></button>}
    {arrows.canScrollRight && <button className="annotation-filter-arrow is-right" onClick={() => page('right')}
      aria-label={t('app.line_marker_filters_scroll_right')} title={t('app.line_marker_filters_scroll_right')}><ChevronRight size={11} /></button>}
  </div>;
}
