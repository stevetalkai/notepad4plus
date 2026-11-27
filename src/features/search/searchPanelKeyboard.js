// Follow the platform modifier used by useDesktopEvents; macOS is a development host.
export function searchPanelKeyboardAction(event, platform = globalThis.navigator?.platform ?? '') {
  if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) return null;
  if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) return 'closePanel';
  if (event.key !== 'Enter' || event.altKey || event.shiftKey) return null;
  const mac = /Mac/.test(platform);
  const modifier = mac ? event.metaKey : event.ctrlKey;
  const extraModifier = mac ? event.ctrlKey : event.metaKey;
  if (extraModifier) return null;
  return modifier ? 'findAll' : 'next';
}

const menuSelector = '[role="menu"], details.app-popover[open], .find-widget.visible, .suggest-widget.visible, '
  + '.parameter-hints-widget.visible, .quick-input-widget, .monaco-menu-container, .context-view';

function hasVisibleMenu(root, window) {
  if ([...root.querySelectorAll(menuSelector)].some(node => {
    const bounds = node.getBoundingClientRect();
    return bounds.width > 0 && bounds.height > 0 && window.getComputedStyle(node).visibility !== 'hidden';
  })) return true;
  return [...root.querySelectorAll('.shadow-root-host')].some(node => node.shadowRoot && hasVisibleMenu(node.shadowRoot, window));
}

export function searchPanelWindowAction(event, panel, platform) {
  const action = searchPanelKeyboardAction(event, platform);
  // A normal Enter in the editor must keep inserting a newline.
  if (!action || action === 'next' || !panel) return null;
  const page = panel.ownerDocument, window = page.defaultView;
  if ([...page.querySelectorAll('dialog[open]')].some(dialog => dialog !== panel)) return null;
  if (hasVisibleMenu(page, window)) return null;
  return action;
}
