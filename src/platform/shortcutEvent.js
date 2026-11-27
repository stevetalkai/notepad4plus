export const shortcutComposing = event => event.isComposing || event.keyCode === 229;

export function shortcutKey(event) {
  // Option changes letters to symbols on Mac keyboards. Physical letter
  // positions preserve the application shortcut while normal typing is left alone.
  if (event.altKey && /^Key[A-Z]$/.test(event.code ?? '')) return event.code.slice(3).toLowerCase();
  return event.key?.toLowerCase() ?? '';
}
