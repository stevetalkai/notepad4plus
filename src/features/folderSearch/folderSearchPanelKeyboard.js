export function folderSearchPanelKey(event, panel, platform = globalThis.navigator?.platform ?? '') {
  if (!panel || event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) return false;
  const page = panel.ownerDocument;
  if (!panel.contains(page.activeElement) && !panel.contains(event.target)) return false;
  if ([...page.querySelectorAll('dialog[open]')].some(dialog => dialog !== panel)) return false;
  if (event.target?.closest?.('[role="menu"], [role="dialog"]:not(dialog)')) return false;
  if (event.key === 'Escape') return !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
  const mac = /Mac/.test(platform);
  return event.key.toLowerCase() === 'w' && !event.altKey && !event.shiftKey
    && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);
}
