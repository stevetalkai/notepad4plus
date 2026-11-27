// Independent expectations for the published application shortcuts. Script
// quantity is separate from its assignable number (1..9, at most five pins).
export const shortcutCases = [
  ['keyboard-shortcuts', 'Shift+/'], ['commands', 'Shift+P'],
  ['new', 'N'], ['open', 'O'], ['save', 'S'], ['save-as', 'Shift+S'],
  ['close', 'W'], ['reopen', 'Shift+T'], ['file-info', 'Alt+I'],
  ['print', 'Alt+P'], ['quit', 'Q'],
  ['undo', 'Z'], ['redo', 'Shift+Z'], ['cut', 'X'], ['copy', 'C'], ['paste', 'V'], ['select-all', 'A'],
  ['duplicate-line', 'D'], ['delete-line', 'Shift+L'], ['move-line-up', 'Shift+Up'],
  ['move-line-down', 'Shift+Down'], ['join-lines', 'J'], ['comment', '/'],
  ['find', 'F'], ['replace', 'Alt+F'], ['quick-open', 'P'], ['goto-symbol', 'Shift+O'], ['goto-line', 'L'],
  ['workspace-locator', 'Shift+Alt+F'], ['workspace-search', 'Shift+F'],
  ['zen-mode', 'Shift+K'], ['font-increase', '='], ['font-decrease', '-'], ['font-reset', '0'],
  ['toggle-bookmark', 'Alt+K'], ['next-bookmark', 'Shift+Alt+K'],
  ['previous-bookmark', null], ['bookmarks', 'Shift+B'],
];

export const browserGlobalIds = new Set(['keyboard-shortcuts', 'commands', 'new', 'open', 'save', 'save-as',
  'close', 'reopen', 'file-info', 'find', 'replace', 'quick-open', 'workspace-locator', 'workspace-search',
  'zen-mode', 'font-increase', 'font-decrease', 'font-reset', 'toggle-bookmark', 'next-bookmark',
  'previous-bookmark', 'bookmarks']);

export function eventForShortcut(binding, platform, patch = {}) {
  const mac = /Mac/.test(platform), parts = binding.split('+'), key = parts.at(-1);
  const code = /^[A-Z]$/.test(key) ? `Key${key}` : /^[0-9]$/.test(key) ? `Digit${key}`
    : ({ '/': 'Slash', '=': 'Equal', '-': 'Minus', Up: 'ArrowUp', Down: 'ArrowDown' })[key];
  return { key: key.toLowerCase(), code, ctrlKey: !mac || parts.includes('Ctrl'), metaKey: mac,
    altKey: parts.includes('Alt'), shiftKey: parts.includes('Shift'), isComposing: false, keyCode: 0, repeat: false,
    ...patch };
}

export const bindingFor = (binding, platform) => binding ?? (/Mac/.test(platform) ? 'Shift+Alt+Ctrl+K' : 'Shift+Alt+J');
