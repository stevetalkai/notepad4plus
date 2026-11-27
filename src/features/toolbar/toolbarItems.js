// Settings shows the same controls, icons and reading order as the main toolbar.
export const TOOLBAR_GROUPS = [
  [{ id: 'sidebar', key: 'folder_sidebar', iconKey: 'sidebar', color: 'neutral' }],
  [{ id: 'mode', key: 'display_mode', iconKey: 'mode-switch', color: 'neutral' }],
  [
    { id: 'open', key: 'open_file', iconKey: 'open-file' },
    { id: 'save', key: 'save', iconKey: 'save' },
    { id: 'save-as', key: 'save_as', iconKey: 'save-as' },
  ],
  [{ id: 'new', key: 'new_tab', iconKey: 'new-tab', color: 'tab' }],
  [
    { id: 'find', key: 'search', iconKey: 'search' },
    { id: 'bookmarks', key: 'bookmarks', iconKey: 'bookmarks' },
    { id: 'goto-symbol', key: 'symbols', iconKey: 'symbols' },
    { id: 'minimap', key: 'minimap', iconKey: 'minimap' },
    { id: 'column-selection', key: 'column_selection', iconKey: 'column-select' },
    { id: 'snippets', key: 'snippets', iconKey: 'snippets' },
    { id: 'preview', key: 'preview', iconKey: 'md-preview' },
    { id: 'history', key: 'file_history', iconKey: 'history' },
    { id: 'compare', key: 'compare', iconKey: 'diff' },
  ].map(item => ({ ...item, color: 'edit' })),
  [
    { id: 'ai', key: 'ai', iconKey: 'ai', color: 'edit' },
    { id: 'scripts', key: 'scripts', iconKey: 'terminal', color: 'script' },
    { id: 'script-list', key: 'script_list', iconKey: 'pin', color: 'script' },
  ],
  [
    { id: 'commands', key: 'command_palette', iconKey: 'command-palette', color: 'neutral' },
    { id: 'settings', key: 'settings', iconKey: 'settings', color: 'neutral' },
    { id: 'about', key: 'about', iconKey: 'about', color: 'neutral' },
  ],
];
export const TOOLBAR_ITEMS = TOOLBAR_GROUPS.flat();
export const REQUIRED_TOOLBAR_ITEMS = new Set(['settings', 'about']);
export const ESSENTIAL_TOOLBAR_ITEMS = new Set(['sidebar', 'open', 'save', 'save-as', 'new', 'find', 'preview', 'ai', 'commands', ...REQUIRED_TOOLBAR_ITEMS]);
