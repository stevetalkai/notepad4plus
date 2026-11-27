const pending = new WeakMap();
function demoSelection(root) {
  const page = root?.ownerDocument ?? root, active = page?.activeElement;
  const focused = active?.closest?.('.script-demo-dialog');
  if (!focused?.isConnected || !root.contains(focused) && root !== focused) return null;
  if (['INPUT', 'TEXTAREA'].includes(active.tagName)) return { host: focused,
    text: active.value.slice(active.selectionStart, active.selectionEnd) };
  const selection = page?.getSelection?.();
  if (!selection || selection.isCollapsed || !selection.rangeCount
    || !focused.contains(selection.anchorNode) || !focused.contains(selection.focusNode)) return null;
  const text = selection.toString();
  return text ? { host: focused, text } : null;
}

// Browser copy and the native menu share one operation for the current demo.
export async function copyScriptDemoSelection({ platform, root = globalThis.document }) {
  if (!root || typeof platform?.writeClipboardText !== 'function') return false;
  const selected = demoSelection(root);
  if (!selected) return false;
  if (!selected.text) return true;
  if (pending.has(selected.host)) return pending.get(selected.host);
  const copy = Promise.resolve().then(() => platform.writeClipboardText({ text: selected.text, columnBlockLineCount: null }))
    .then(() => true);
  pending.set(selected.host, copy);
  try { return await copy; }
  finally { if (pending.get(selected.host) === copy) pending.delete(selected.host); }
}

export function installScriptDemoClipboard(host, platform, onError) {
  if (!host || typeof platform?.writeClipboardText !== 'function') return () => {};
  let disposed = false;
  const copy = event => {
    if (disposed || event.defaultPrevented || !demoSelection(host)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    copyScriptDemoSelection({ platform, root: host }).catch(error => { if (!disposed) onError?.(error); });
  };
  const page = host.ownerDocument;
  page.addEventListener('copy', copy, true);
  return () => { disposed = true; page.removeEventListener('copy', copy, true); };
}
