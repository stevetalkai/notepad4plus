import { useEffect, useRef } from 'react';
import { BookmarksPanel } from '../annotations/BookmarksPanel.jsx';
import { LineMarkersPanel } from '../annotations/LineMarkersPanel.jsx';
import { LineMarkerMenu } from '../annotations/LineMarkerMenu.jsx';
import './annotationOverlays.css';

function GutterMenu({ controls, onAction }) {
  const ref = useRef(null);
  const target = controls.menu;
  useEffect(() => {
    const node = ref.current;
    node.querySelector('button')?.focus();
    const outside = event => { if (!node.contains(event.target)) controls.close(); };
    const escape = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); controls.close(); target.editor.focus(); } };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => { window.removeEventListener('pointerdown', outside, true); window.removeEventListener('keydown', escape, true); };
  }, [target]);
  const document = controls.store.getDocument(target.documentId);
  const run = (id, styleId) => onAction(id, target.documentId, { annotationTarget: target, styleId });
  return <div className="annotation-gutter-menu" ref={ref} style={{ position: 'fixed', zIndex: 100,
    left: Math.min(target.clientX, window.innerWidth - 230), top: Math.min(target.clientY, window.innerHeight - 350) }}>
    <LineMarkerMenu hasBookmark={document?.bookmarks.some(item => item.line === target.line)}
      markerStyleId={document?.markers.find(item => item.line === target.line)?.styleId}
      onToggleBookmark={() => run('toggle-bookmark')} onSelect={style => run('set-line-marker', style)}
      onRemove={() => run('remove-line-marker')} />
  </div>;
}

export function AnnotationOverlays({ controls, onAction }) {
  const target = controls.panel?.target;
  const run = id => onAction(id, target?.documentId, { annotationTarget: target, annotationScope: controls.scope });
  return <>
    {controls.panel?.type === 'bookmarks' && <BookmarksPanel items={controls.items} selectedId={controls.selectedId}
      scope={controls.scope} availableScopes={controls.availableScopes} onScopeChange={controls.setScope}
      loading={controls.loading} opening={controls.opening} error={controls.error}
      warning={controls.warning} saving={controls.saving} onRetry={controls.retry}
      onSelect={controls.setSelectedId} onOpen={controls.openItem} onToggleCurrent={() => run('toggle-bookmark')}
      onClear={() => run('clear-bookmarks')} onClose={controls.close} />}
    {controls.panel?.type === 'line-markers' && <LineMarkersPanel items={controls.items} selectedId={controls.selectedId}
      loading={controls.loading} opening={controls.opening} error={controls.error}
      warning={controls.warning} saving={controls.saving} onRetry={controls.retry}
      styleId={controls.styleId} onSelect={controls.setSelectedId} onOpen={controls.openItem}
      onFilter={controls.setStyleId} onClose={controls.close} />}
    {controls.menu && <GutterMenu controls={controls} onAction={onAction} />}
  </>;
}
