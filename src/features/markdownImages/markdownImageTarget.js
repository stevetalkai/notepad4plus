import { isMarkdownEditingEntry, selectionSignature } from '../markdownEditing/markdownEditingContext.js';
import { markdownModelVersion } from '../markdownPreview/markdownPreviewTarget.js';

export function captureMarkdownImageTarget(session, split) {
  const focused = split.resolveTarget?.();
  const documentId = focused?.documentId ?? session.activeId;
  const entry = session.entries.get(documentId);
  const editor = focused?.documentId === documentId ? focused.editor : split.primaryEditor.current;
  if (session.disposed || session.restoring || !isMarkdownEditingEntry(entry) || editor?.getModel?.() !== entry.buffer) return null;
  return { documentId, entry, editor, model: entry.buffer, role: focused?.role ?? 'primary',
    version: markdownModelVersion(entry.buffer), source: entry.buffer.getValue(), path: entry.metadata.path,
    selectionSignature: selectionSignature(editor) };
}
export function markdownImageTargetCurrent(target, session, split, { selection = false } = {}) {
  const current = captureMarkdownImageTarget(session, split);
  return !!target && !!current && target.documentId === current.documentId && target.entry === current.entry
    && target.editor === current.editor && target.model === current.model && target.version === current.version
    && target.path === current.path && (!selection || target.selectionSignature === current.selectionSignature);
}
