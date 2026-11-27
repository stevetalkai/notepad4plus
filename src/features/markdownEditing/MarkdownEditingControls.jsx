import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../i18n/zh-Hans.js';
import { badgedLabel } from '../../extensions.js';
import { markdownActionLabel, markdownEditingError } from './markdownActionPresentation.js';
import './markdownEditingMenus.css';

export function MarkdownEditingControls({ state, controller }) {
  const preserveSelection = event => { event.preventDefault(); event.stopPropagation(); };
  const quick = state.quickAction, selection = state.selectionMenu;
  return <>
    {quick && <button type="button" className={`markdown-editing-quick is-${quick.marker.toLowerCase()}`}
      style={{ top: quick.top }} title={markdownActionLabel(quick, t)} aria-label={markdownActionLabel(quick, t)}
      onMouseDown={preserveSelection} onClick={event => { event.stopPropagation(); controller.runQuickAction(); }}>{quick.marker || 'MD'}</button>}
    {selection && <div className="markdown-editing-selection" style={{ top: selection.top, left: selection.left }}
      onMouseDown={preserveSelection} onClick={event => event.stopPropagation()}>
      {selection.actions.map(action => <button type="button" key={action.id} title={markdownActionLabel(action, t)}
        aria-label={markdownActionLabel(action, t)} onClick={() => controller.runSelectionAction(action.id)}>{action.compactLabel}</button>)}
    </div>}
    {state.menu && <MarkdownEditingContextMenu menu={state.menu} controller={controller} />}
    {state.error && !state.linkDialog && !state.tableDialog && <p className="markdown-editing-inline-error" role="alert">{markdownEditingError(state.error, t)}</p>}
  </>;
}

export function MarkdownEditingContextMenu({ menu, controller }) {
  const ref = useRef(null), [layout, setLayout] = useState(null);
  useLayoutEffect(() => {
    const element = ref.current, doc = element.ownerDocument, win = doc.defaultView;
    const update = () => {
      const width = win.innerWidth || doc.documentElement.clientWidth, height = win.innerHeight || doc.documentElement.clientHeight;
      const rect = element.getBoundingClientRect(), maxWidth = Math.max(0, width - 16), maxHeight = Math.max(0, height - 16);
      const menuWidth = Math.min(Math.max(rect.width, element.scrollWidth), maxWidth);
      const menuHeight = Math.min(Math.max(rect.height, element.scrollHeight), maxHeight);
      const left = menuWidth > width - 8 - menu.x && menu.x - 8 > width - 8 - menu.x ? menu.x - menuWidth : menu.x;
      const top = menuHeight > height - 8 - menu.y && menu.y - 8 > height - 8 - menu.y ? menu.y - menuHeight : menu.y;
      setLayout({ left: Math.max(8, Math.min(left, width - 8 - menuWidth)), top: Math.max(8, Math.min(top, height - 8 - menuHeight)), maxWidth, maxHeight });
    };
    const outside = event => { if (!element.contains(event.target)) controller.closeMenu(); };
    const key = event => { if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); controller.closeMenu(); } };
    update(); win.addEventListener('resize', update); doc.addEventListener('pointerdown', outside, true); doc.addEventListener('keydown', key, true);
    return () => { win.removeEventListener('resize', update); doc.removeEventListener('pointerdown', outside, true); doc.removeEventListener('keydown', key, true); };
  }, [menu, controller]);
  return createPortal(<div ref={ref} className="markdown-editing-context" role="menu"
    style={layout ?? { left: menu.x, top: menu.y, maxWidth: 'calc(100vw - 16px)', maxHeight: 'calc(100vh - 16px)', visibility: 'hidden' }}
    onMouseDown={event => event.preventDefault()} onClick={event => event.stopPropagation()}>
    <div className="markdown-editing-menu-title">{menu.marker} · {t('app.markdown_line')} {menu.line}</div>
    {menu.actions.map(action => <button type="button" role="menuitem" key={action.id} onClick={() => controller.runAction(action.id)}>
      <span>{badgedLabel({ badge: controller.actionBadge(action.id) }, markdownActionLabel(action, t))}</span>{action.checked && <span className="markdown-editing-check">✓</span>}
    </button>)}
  </div>, document.body);
}
