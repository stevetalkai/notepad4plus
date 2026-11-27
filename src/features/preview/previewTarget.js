import { structuredPreviewKind } from '../structuredPreview/previewTarget.js';
import { isMarkdownPreviewEntry } from '../markdownPreview/markdownPreviewTarget.js';
import { isHTMLPreviewEntry } from '../htmlPreview/htmlPreviewTarget.js';
import { isImagePreviewEntry } from '../imagePreview/imagePreviewTarget.js';

export function documentPreviewKind(entry) {
  // The original catalog checks image extensions first.
  if (isImagePreviewEntry(entry)) return 'image';
  if (entry?.buffer?.performanceLarge || entry?.metadata?.streamed) return null;
  return structuredPreviewKind(entry) ?? (isMarkdownPreviewEntry(entry) ? 'markdown' : isHTMLPreviewEntry(entry) ? 'html' : null);
}

// The window's preview preference is shared; format-specific limits stay separate.
export function primaryPreviewEntry(session, id = session.activeId) {
  if (session.disposed || session.restoring) return null;
  const entry = session.entries.get(id);
  return documentPreviewKind(entry) ? entry : null;
}
