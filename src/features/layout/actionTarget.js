// main closes/pins the primary active tab and opens its history. Saving and
// text commands instead use the last editor with text focus.
const primaryActions = new Set(['close', 'pin', 'close-tabs', 'history', 'compare-disk', 'compare-saved', 'compare-clipboard',
  'reload-disk', 'ignore-disk', 'split-open', 'file-info', 'reveal-workspace-document', 'reveal-document', 'copy-document-path',
  ]);

const globalActions = new Set(['new', 'open', 'recent', 'clear-recent', 'reopen', 'quit', 'settings', 'snippets-settings',
  'layout-single', 'layout-columns', 'layout-rows', 'layout-grid', 'toolbar-compact', 'workspace-file-group',
  'about', 'keyboard-shortcuts', 'commands', 'sidebar', 'theme', 'normal-mode', 'zen-mode', 'minimal-mode', 'font-increase', 'font-decrease', 'font-reset',
  'open-folder', 'close-workspace', 'refresh-workspace', 'workspace-file', 'workspace-locator', 'workspace-search', 'workspace-search-folder', 'workspace-compare-mark', 'workspace-compare',
  'workspace-create-file', 'workspace-duplicate-file', 'workspace-rename', 'workspace-trash',
  'workspace-show-node', 'workspace-copy-path', 'workspace-copy-name', 'workspace-collapse-directory',
  'quick-open', 'activate-tab', 'navigate-back', 'navigate-forward',
  'open-saved-workspace', 'workspace-records', 'toggle-workspace-favorite', 'clear-recent-workspaces', 'ai-settings', 'import-mac-data']);

export const commandNeedsCapturedTarget = id => !globalActions.has(id);

export function resolveActionTarget(session, split, id, explicitId) {
  return split.resolveTarget(explicitId ?? (primaryActions.has(id) ? session.activeId : undefined));
}

export function capturedCommandTarget(id, primary, focused) {
  return primaryActions.has(id) ? primary : focused;
}
