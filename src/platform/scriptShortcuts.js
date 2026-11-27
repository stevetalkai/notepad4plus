// Original macOS shortcut is Command+Option+1..9. Windows/Linux use Ctrl+Alt.
// AltGraph enters text on many keyboards and must not be treated as a command.
export function scriptShortcutAction(event, platform = '') {
  if (event.isComposing || event.keyCode === 229 || event.repeat || event.shiftKey || !event.altKey || event.getModifierState?.('AltGraph')) return null;
  const mac = /Mac/.test(platform);
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return null;
  const code = /^Digit([1-9])$/.exec(event.code ?? '');
  const slot = code?.[1] ?? (/^[1-9]$/.test(event.key) ? event.key : null);
  return slot ? `script-slot-${slot}` : null;
}

export const scriptShortcutLabel = (slot, platform = '') => /Mac/.test(platform) ? `⌘⌥${slot}` : `Ctrl+Alt+${slot}`;
