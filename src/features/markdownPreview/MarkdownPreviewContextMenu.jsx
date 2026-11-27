import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../i18n/zh-Hans.js';
import './markdownPreviewContextMenu.css';

export function MarkdownPreviewContextMenu({ state, controller }) {
  return state.contextMenu ? <OpenPreviewContextMenu menu={state.contextMenu} actions={controller.contextActions} /> : null;
}

function OpenPreviewContextMenu({ menu, actions }) {
  const ref = useRef(null), [layout, setLayout] = useState(null);
  useLayoutEffect(() => {
    const element = ref.current, page = element.ownerDocument, win = page.defaultView;
    const update = () => {
      const width = win.innerWidth, height = win.innerHeight, rect = element.getBoundingClientRect();
      const maxWidth = Math.max(0, width - 16), maxHeight = Math.max(0, height - 16);
      const left = rect.width > width - 8 - menu.x ? menu.x - rect.width : menu.x;
      const top = rect.height > height - 8 - menu.y ? menu.y - rect.height : menu.y;
      setLayout({ left: Math.max(8, Math.min(left, width - 8 - rect.width)), top: Math.max(8, Math.min(top, height - 8 - rect.height)), maxWidth, maxHeight });
    };
    const outside = event => { if (!element.contains(event.target)) actions.close(); };
    const escape = event => { if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); actions.close(); } };
    update(); win.addEventListener('resize', update); page.addEventListener('pointerdown', outside, true); page.addEventListener('keydown', escape, true);
    return () => { win.removeEventListener('resize', update); page.removeEventListener('pointerdown', outside, true); page.removeEventListener('keydown', escape, true); };
  }, [menu, actions]);
  return createPortal(<div ref={ref} className="markdown-preview-context-menu" role="menu"
    style={layout ?? { left: menu.x, top: menu.y, visibility: 'hidden' }}
    onMouseDown={event => event.preventDefault()} onClick={event => event.stopPropagation()}>
    {menu.image ? <>
      <button type="button" role="menuitem" disabled={!menu.loaded} onClick={() => actions.copyImage(menu)}>{t('app.markdown_preview_copy_image')}</button>
      {menu.local && <button type="button" role="menuitem" onClick={() => actions.revealImage(menu)}>{t('app.reveal_in_file_manager')}</button>}
    </> : <button type="button" role="menuitem" onClick={() => actions.copyText(menu)}>{t('app.copy')}</button>}
  </div>, document.body);
}
