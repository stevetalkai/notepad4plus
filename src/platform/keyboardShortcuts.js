export function keyboardShortcutsAction(event, platform = '') {
  if (event.isComposing || event.keyCode === 229 || event.repeat || !event.shiftKey || event.altKey) return null;
  const mac = /Mac/.test(platform);
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return null;
  // Shift+/ produces ? on many layouts; prefer the physical Slash key.
  return event.code === 'Slash' || ['/', '?'].includes(event.key) ? 'keyboard-shortcuts' : null;
}
