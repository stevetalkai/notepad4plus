import { t } from '../../i18n/zh-Hans.js';

// Only bindings currently installed by the native menu/editor are listed.
const entries = [
  ['general', 'keyboard-shortcuts', 'keyboard_shortcuts', 'CmdOrCtrl+Shift+/'],
  ['general', 'commands', 'command_palette', 'CmdOrCtrl+Shift+P'],
  ['file', 'new', 'new_tab', 'CmdOrCtrl+N'],
  ['file', 'open', 'open_file', 'CmdOrCtrl+O'],
  ['file', 'save', 'save', 'CmdOrCtrl+S'],
  ['file', 'save-as', 'save_as', 'CmdOrCtrl+Shift+S'],
  ['file', 'close', 'close_tab', 'CmdOrCtrl+W'],
  ['file', 'reopen', 'reopen_closed', 'CmdOrCtrl+Shift+T'],
  ['file', 'file-info', 'file_information', 'CmdOrCtrl+Alt+I'],
  ['file', 'print', 'print', 'CmdOrCtrl+Alt+P'],
  ['file', 'quit', 'quit', 'CmdOrCtrl+Q'],
  ['edit', 'undo', 'undo', 'CmdOrCtrl+Z'],
  ['edit', 'redo', 'redo', 'CmdOrCtrl+Shift+Z'],
  ['edit', 'cut', 'cut', 'CmdOrCtrl+X'],
  ['edit', 'copy', 'copy', 'CmdOrCtrl+C'],
  ['edit', 'paste', 'paste', 'CmdOrCtrl+V'],
  ['edit', 'select-all', 'select_all', 'CmdOrCtrl+A'],
  ['edit', 'duplicate-line', 'duplicate_line', 'CmdOrCtrl+D'],
  ['edit', 'delete-line', 'delete_current_line', 'CmdOrCtrl+Shift+L'],
  ['edit', 'move-line-up', 'move_line_up', 'CmdOrCtrl+Shift+Up'],
  ['edit', 'move-line-down', 'move_line_down', 'CmdOrCtrl+Shift+Down'],
  ['edit', 'join-lines', 'join_lines', 'CmdOrCtrl+J'],
  ['edit', 'comment', 'toggle_line_comment', 'CmdOrCtrl+/'],
  ['edit', 'find', 'find', 'CmdOrCtrl+F'],
  ['edit', 'replace', 'replace', 'CmdOrCtrl+Alt+F'],
  ['edit', 'quick-open', 'quick_open', 'CmdOrCtrl+P'],
  ['edit', 'goto-symbol', 'goto_symbol', 'CmdOrCtrl+Shift+O'],
  ['edit', 'goto-line', 'goto_line', 'CmdOrCtrl+L'],
  ['edit', 'workspace-locator', 'workspace_file_locator', 'CmdOrCtrl+Shift+Alt+F'],
  ['edit', 'workspace-search', 'workspace_search', 'CmdOrCtrl+Shift+F'],
  ['view', 'zen-mode', 'zen_mode', 'CmdOrCtrl+Shift+K'],
  ['view', 'font-increase', 'increase_font_size', 'CmdOrCtrl+='],
  ['view', 'font-decrease', 'decrease_font_size', 'CmdOrCtrl+-'],
  ['view', 'font-reset', 'reset_font_size', 'CmdOrCtrl+0'],
  ['bookmarks', 'toggle-bookmark', 'toggle_bookmark', 'CmdOrCtrl+Alt+K'],
  ['bookmarks', 'next-bookmark', 'next_bookmark', 'CmdOrCtrl+Shift+Alt+K'],
  ['bookmarks', 'previous-bookmark', 'previous_bookmark', null],
  ['bookmarks', 'bookmarks', 'show_bookmarks', 'CmdOrCtrl+Shift+B'],
  ['script', 'script-slots', 'script_shortcut', 'CmdOrCtrl+Alt+1–9'],
];

export function shortcutKeys(binding, platform = '') {
  const mac = /Mac/.test(platform);
  const names = { CmdOrCtrl: mac ? '⌘' : 'Ctrl', Shift: mac ? '⇧' : 'Shift',
    Alt: mac ? '⌥' : 'Alt', Ctrl: mac ? '⌃' : 'Ctrl', Up: '↑', Down: '↓' };
  return binding.split('+').map(key => names[key] ?? key).join(mac ? '' : '+');
}

export function shortcutSections(platform = '', query = '') {
  const needle = query.trim().toLocaleLowerCase();
  const groups = new Map();
  for (const [category, id, key, original] of entries) {
    const binding = original ?? (/Mac/.test(platform) ? 'Cmd+Shift+Alt+Ctrl+K' : 'Ctrl+Shift+Alt+J');
    const resolved = binding.replace(/^Cmd\+/, 'CmdOrCtrl+');
    const label = t(`app.${key}`), title = t(`app.kb.category_${category}`), keys = shortcutKeys(resolved, platform);
    if (needle && !`${label} ${title} ${keys} ${binding}`.toLocaleLowerCase().includes(needle)) continue;
    if (!groups.has(category)) groups.set(category, { id: category, title, items: [] });
    groups.get(category).items.push({ id, label, keys });
  }
  return [...groups.values()];
}
