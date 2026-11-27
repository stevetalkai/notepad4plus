const pending = new WeakMap();
const selector = '[data-markdown-preview]';

export function markdownPreviewSelection(root = globalThis.document) {
  const page = root?.ownerDocument ?? root, selection = page?.getSelection?.();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const anchor = selection.anchorNode?.nodeType === 1 ? selection.anchorNode : selection.anchorNode?.parentElement;
  const host = root.matches?.(selector) ? root : anchor?.closest?.(selector);
  if (!host?.isConnected || !root.contains(host) || !host.contains(selection.anchorNode) || !host.contains(selection.focusNode)
    || host.closest('[hidden], [inert]') || host.dataset.previewCurrent === 'false') return null;
  const active = page.activeElement;
  if (active?.closest?.('dialog') || (active?.matches?.('input,textarea,[contenteditable="true"]') && !host.contains(active))) return null;
  const text = String(selection.toString?.() ?? '');
  return text.trim() ? { host, text } : null;
}

export const markdownPreviewFocused = (root = globalThis.document) => !!root?.activeElement?.closest?.(selector)
  || !!markdownPreviewSelection(root);

export async function runMarkdownPreviewClipboardCommand({ id, platform, root = globalThis.document }) {
  if (id !== 'copy' || !root) return false;
  const selected = markdownPreviewSelection(root);
  if (!selected) return false;
  if (pending.has(selected.host)) return pending.get(selected.host);
  const operation = Promise.resolve().then(() => platform.writeClipboardText({ text: selected.text, columnBlockLineCount: null })).then(() => true);
  pending.set(selected.host, operation);
  try { return await operation; } finally { if (pending.get(selected.host) === operation) pending.delete(selected.host); }
}

export function installMarkdownPreviewClipboard(host, platform, onError) {
  if (!host) return () => {};
  const page = host.ownerDocument;
  let disposed = false;
  const copy = event => {
    if (event.defaultPrevented || !markdownPreviewSelection(host)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    runMarkdownPreviewClipboardCommand({ id: 'copy', platform, root: host })
      .catch(error => { if (!disposed) onError?.(error); });
  };
  page.addEventListener('copy', copy, true);
  return () => { disposed = true; page.removeEventListener('copy', copy, true); };
}

export function markdownPreviewFullText(host) {
  if (!host) return '';
  const ignored = [...host.querySelectorAll('[data-markdown-code-copy="true"],.markdown-heading-anchor')];
  const hidden = ignored.map(node => node.hidden);
  try {
    ignored.forEach(node => { node.hidden = true; });
    return String(host.innerText ?? host.textContent ?? '').trim();
  } finally { ignored.forEach((node, index) => { node.hidden = hidden[index]; }); }
}
