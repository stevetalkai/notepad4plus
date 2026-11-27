import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../i18n/zh-Hans.js';
import { jsonContextMenuDescriptor } from './core/contextMenu.js';

export function JSONExplorerContextMenu({ menu, document, localization, actions, close, disabled = false,
  descriptorForNode = jsonContextMenuDescriptor, showPointer = true }) {
  const ref = useRef(null), node = document.nodesById.get(menu.nodeId), descriptor = descriptorForNode(node, localization);
  useLayoutEffect(() => {
    const element = ref.current, rect = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(menu.x, innerWidth - rect.width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(menu.y, innerHeight - rect.height - 8))}px`;
    element.querySelector('button:not(:disabled)')?.focus();
  }, []);
  useEffect(() => {
    const outside = event => { if (!ref.current?.contains(event.target)) close(); };
    const key = event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.isComposing) return;
      event.preventDefault(); event.stopPropagation();
      const buttons = [...ref.current.querySelectorAll('button:not(:disabled)')], current = buttons.indexOf(globalThis.document.activeElement);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[index]?.focus();
    };
    globalThis.document.addEventListener('pointerdown', outside, true); globalThis.document.addEventListener('keydown', key, true);
    return () => { globalThis.document.removeEventListener('pointerdown', outside, true); globalThis.document.removeEventListener('keydown', key, true); };
  }, [close]);
  if (!descriptor) return null;
  const entries = [
    ['copyKey', localization.copyKey, !descriptor.canCopyKey], ['copyValue', localization.copyValue],
    ['copyJSONPath', localization.copyJSONPath],
    ...(showPointer ? [['copyJSONPointer', localization.copyJSONPointer, !descriptor.canCopyPointer]] : []),
    ['openInEditor', t('app.open_in_editor'), disabled],
  ];
  return createPortal(<div ref={ref} className="json-explorer-context-menu" role="menu" aria-label={localization.title}
    style={{ left: menu.x, top: menu.y }}>
    {entries.map(([action, label, disabled]) => <button type="button" key={action} role="menuitem" disabled={disabled}
      onClick={() => { void actions.performContextAction(menu.nodeId, action); close(); }}>{label}</button>)}
  </div>, globalThis.document.body);
}
