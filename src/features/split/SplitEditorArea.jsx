import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../i18n/zh-Hans.js';
import { EDITOR_ROLES, layoutRoles, groupPairs } from './editorGroups.js';
import { EditorGroupPane } from './EditorGroupPane.jsx';
import { EditorPairControls } from './EditorPairControls.jsx';
import { clampPrimaryEditorWidthRatio, readStoredPrimaryEditorWidthRatio, writeStoredPrimaryEditorWidthRatio } from './splitLayout.js';
import { installSplitPointerDrag } from './splitPointerDrag.js';
import '../../styles/splitEditor.css';
import './editorGroups.css';

const ROW_KEY = 'notepad.primaryEditorHeightRatio';
function storedRatio(key) {
  try { return readStoredPrimaryEditorWidthRatio(globalThis.localStorage, key); } catch { return .5; }
}

export function SplitEditorArea({ session, active, split, appearance, busy, onAction, onStatistics, children, annotationStore, onAnnotationMenu }) {
  const group = useRef(null), stopDrag = useRef(null);
  const [column, setColumn] = useState(() => storedRatio());
  const [row, setRow] = useState(() => storedRatio(ROW_KEY));
  const [dragging, setDragging] = useState(false);
  const layout = split.layout ?? (split.secondaryId ? 'columns' : 'single');
  const roles = layoutRoles(layout);
  const columns = layout === 'columns' || layout === 'grid';
  const rows = layout === 'rows' || layout === 'grid';
  const updateRatio = (axis, value) => {
    const next = clampPrimaryEditorWidthRatio(value);
    (axis === 'y' ? setRow : setColumn)(next);
    try { writeStoredPrimaryEditorWidthRatio(globalThis.localStorage, next, axis === 'y' ? ROW_KEY : undefined); } catch { /* Session layout remains usable. */ }
  };
  useLayoutEffect(() => {
    for (const role of EDITOR_ROLES) split[`${role}Editor`]?.current?.layout();
    split.flushFocus?.();
  }, [layout, column, row, split.focusRequest]);
  useEffect(() => () => stopDrag.current?.(), []);
  const startDrag = (event, direction) => {
    if (busy || event.button !== 0) return;
    event.preventDefault();
    stopDrag.current?.();
    const axis = direction === 'rows' ? 'y' : 'x';
    const rect = group.current.getBoundingClientRect();
    setDragging(true);
    stopDrag.current = installSplitPointerDrag(event, position => {
      updateRatio(axis, (position - (axis === 'x' ? rect.left : rect.top)) / (axis === 'x' ? rect.width : rect.height));
    }, () => { setDragging(false); stopDrag.current = null; }, axis);
  };
  const paneStyle = index => layout === 'single' ? { gridColumn: 1, gridRow: 1 }
    : layout === 'rows' ? { gridColumn: 1, gridRow: index ? 3 : 1 }
    : { gridColumn: index % 2 ? 3 : 1, gridRow: index >= 2 ? 3 : 1 };
  return <section ref={group} className={`editor-area split-editor-group editor-groups layout-${layout}${dragging ? ' is-editor-resizing' : ''}`}
    style={{ gridTemplateColumns: columns ? `minmax(0, ${column}fr) 12px minmax(0, ${1 - column}fr)` : 'minmax(0, 1fr)',
      gridTemplateRows: rows ? `minmax(0, ${row}fr) 12px minmax(0, ${1 - row}fr)` : 'minmax(0, 1fr)' }}>
    {roles.map((role, index) => <EditorGroupPane key={role} role={role} session={session} split={{ ...split, layout }}
      appearance={appearance} busy={busy} onAction={onAction} onStatistics={onStatistics}
      annotationStore={annotationStore} onAnnotationMenu={onAnnotationMenu} style={paneStyle(index)}>{children}</EditorGroupPane>)}
    {groupPairs(layout).map(([first, second, direction]) => {
      const horizontal = direction === 'rows', axis = horizontal ? 'y' : 'x';
      const value = horizontal ? row : column;
      const style = horizontal ? { gridRow: 2, gridColumn: layout === 'grid' && first === 2 ? 3 : 1 }
        : { gridColumn: 2, gridRow: first === 3 ? 3 : 1 };
      return <div key={`${first}-${second}`} className={`editor-group-divider direction-${direction}`} style={style}
        role="separator" aria-label={t('app.split_resize')} aria-orientation={horizontal ? 'horizontal' : 'vertical'}
        aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(value * 100)} tabIndex={busy ? -1 : 0}
        onPointerDown={event => startDrag(event, direction)} onKeyDown={event => {
          if (busy) return;
          const delta = { ArrowLeft: -.025, ArrowUp: -.025, ArrowRight: .025, ArrowDown: .025 }[event.key];
          const next = event.key === 'Home' ? .25 : event.key === 'End' ? .75 : delta === undefined ? null : value + delta;
          if (next !== null) { event.preventDefault(); updateRatio(axis, next); }
        }}><EditorPairControls first={first} second={second} direction={direction} split={split} busy={busy} onAction={onAction} /></div>;
    })}
  </section>;
}
