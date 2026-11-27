const pendingCopies = new WeakMap();

function selectedPreview(root) {
  const page = root?.ownerDocument ?? root;
  const selection = page?.getSelection?.();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const anchor = selection.anchorNode?.nodeType === 1 ? selection.anchorNode : selection.anchorNode?.parentElement;
  const host = root.matches?.('[data-side-by-side-diff]') ? root : anchor?.closest?.('[data-side-by-side-diff]');
  if (!host?.isConnected || !root.contains(host) || !host.contains(selection.anchorNode)
    || !host.contains(selection.focusNode)) return null;
  // A different dialog or input owns Copy after focus moves to it. Selection
  // in a preview may remain highlighted, but it must not copy over that field.
  const active = page.activeElement, dialog = host.closest('dialog');
  if (dialog && active?.closest?.('dialog') !== dialog) return null;
  if (active?.matches?.('input, textarea, [contenteditable="true"]') && !host.contains(active)) return null;
  const text = selection.toString();
  return text ? { host, text } : null;
}

// Native menus call this same entry point. No menu subscription is installed
// here, so a root action cannot duplicate an independent component listener.
export async function runSideBySideClipboardCommand({ id, platform, root = globalThis.document }) {
  if (id !== 'copy' || !root || typeof platform?.writeClipboardText !== 'function') return false;
  const selected = selectedPreview(root);
  if (!selected) return false;
  if (pendingCopies.has(selected.host)) return pendingCopies.get(selected.host);
  const copy = Promise.resolve().then(() => platform.writeClipboardText({ text: selected.text, columnBlockLineCount: null }))
    .then(() => true);
  pendingCopies.set(selected.host, copy);
  try { return await copy; } finally { if (pendingCopies.get(selected.host) === copy) pendingCopies.delete(selected.host); }
}

export function installSideBySideClipboard(host, platform, onError) {
  if (!host || typeof platform?.writeClipboardText !== 'function') return () => {};
  let disposed = false;
  const copy = event => {
    if (disposed || event.defaultPrevented || !selectedPreview(host)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    runSideBySideClipboardCommand({ id: 'copy', platform, root: host })
      .catch(error => { if (!disposed) onError?.(error); });
  };
  // Browser copy events can target document.body when text, rather than a
  // form field, owns the selection. Scope by the actual selected nodes.
  const page = host.ownerDocument;
  page.addEventListener('copy', copy, true);
  return () => { disposed = true; page.removeEventListener('copy', copy, true); };
}
