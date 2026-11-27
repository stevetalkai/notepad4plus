// Desktop menu owns the search shortcuts. Capture the same keys in the browser preview.
import { shortcutKey } from './shortcutEvent.js';

export function searchShortcutAction(event, platform = '') {
  if (event.isComposing || event.keyCode === 229 || event.shiftKey || shortcutKey(event) !== 'f') return null;
  const mac = /Mac/.test(platform);
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return null;
  return event.altKey ? 'replace' : 'find';
}

// Source: fixed main de52d696, workspace search uses CmdOrCtrl+Shift+F.
export function folderSearchShortcutAction(event, platform = '') {
  if (event.isComposing || event.keyCode === 229 || !event.shiftKey || event.altKey
    || shortcutKey(event) !== 'f') return null;
  const mac = /Mac/.test(platform);
  if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return null;
  return 'workspace-search';
}
