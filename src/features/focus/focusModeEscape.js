const editorLayerSelector = '.find-widget.visible, .suggest-widget.visible, .parameter-hints-widget.visible, '
  + '.quick-input-widget, .monaco-menu-container, .context-view, .monaco-menu .actions-container[role="menu"]';

function visible(node) {
  const bounds = node.getBoundingClientRect();
  return bounds.width > 0 && bounds.height > 0 && getComputedStyle(node).visibility !== 'hidden';
}

function hasEditorLayer(scope) {
  if ([...scope.querySelectorAll(editorLayerSelector)].some(visible)) return true;
  // Monaco mounts fixed context menus in an open shadow root. Its host can
  // have zero size while the positioned menu inside is still visible.
  return [...scope.querySelectorAll('.shadow-root-host')].some((host) => host.shadowRoot && hasEditorLayer(host.shadowRoot));
}

export function hasFocusModeLayer(root, page = document) {
  if (root.querySelector('dialog[open]')) return true;
  if ([...root.querySelectorAll('details.app-popover[open], [role="menu"]')].some(visible)) return true;
  return hasEditorLayer(page);
}

// Decide before Monaco consumes Escape (including an empty cancelSelection).
// Open layers receive the key; otherwise exit without changing the selection.
export function installFocusModeEscape(target, { root, enabled, exit, hasLayer = hasFocusModeLayer }) {
  const capture = event => {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || !enabled() || hasLayer(root())) return;
    event.preventDefault();
    event.stopPropagation();
    exit();
  };
  target.addEventListener('keydown', capture, true);
  return () => target.removeEventListener('keydown', capture, true);
}
