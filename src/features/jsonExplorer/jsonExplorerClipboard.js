const pendingCopies = new WeakMap();

function selectedExplorer(root) {
  const page = root?.ownerDocument ?? root, selection = page?.getSelection?.();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const anchor = selection.anchorNode?.nodeType === 1 ? selection.anchorNode : selection.anchorNode?.parentElement;
  const host = root.matches?.('[data-json-explorer]') ? root : anchor?.closest?.('[data-json-explorer]');
  if (!host?.isConnected || !root.contains(host) || !host.contains(selection.anchorNode) || !host.contains(selection.focusNode)) return null;
  const active = page.activeElement;
  if (active?.closest?.('dialog[open]') && !host.contains(active)) return null;
  if (active?.matches?.('input, textarea, [contenteditable="true"]')) return null;
  const text = selection.toString();
  return text ? { host, text } : null;
}

// Root native-menu routing uses this same function; this feature does not listen
// for native menu events itself or modify the primary editor's selection.
export async function runJSONExplorerClipboardCommand({ id, platform, root = globalThis.document }) {
  if (id !== 'copy' || !root || typeof platform?.writeClipboardText !== 'function') return false;
  const selected = selectedExplorer(root);
  if (!selected) return false;
  if (pendingCopies.has(selected.host)) return pendingCopies.get(selected.host);
  const copy = Promise.resolve().then(async () => {
    await platform.writeClipboardText({ text: selected.text, columnBlockLineCount: null }); return true;
  });
  pendingCopies.set(selected.host, copy);
  try { return await copy; } finally { if (pendingCopies.get(selected.host) === copy) pendingCopies.delete(selected.host); }
}

export function installJSONExplorerClipboard(host, platform, onError) {
  if (!host || typeof platform?.writeClipboardText !== 'function') return () => {};
  let disposed = false;
  const copy = event => {
    if (disposed || event.defaultPrevented || !selectedExplorer(host)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    runJSONExplorerClipboardCommand({ id: 'copy', platform, root: host })
      .catch(error => { if (!disposed && host.isConnected) onError?.(error); });
  };
  host.ownerDocument.addEventListener('copy', copy, true);
  return () => {
    disposed = true; host.ownerDocument.removeEventListener('copy', copy, true);
  };
}
