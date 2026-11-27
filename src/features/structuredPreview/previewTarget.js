import { isJSONPreviewEntry } from '../jsonPreview/jsonPreviewTarget.js';

// main EditorViewModel.swift:9385-9399: primary JSON/YAML, ordinary size.
export function structuredPreviewKind(entry) {
  if (isJSONPreviewEntry(entry)) return 'json';
  const model = entry?.buffer;
  if (!model || model.isDisposed?.() || model.performanceLarge) return null;
  const language = model.requestedLanguage ?? model.getLanguageId?.();
  const yaml = /\.ya?ml$/iu.test(entry.metadata.name) || language === 'yaml';
  return yaml && Math.max(model.getValueLength?.() ?? 0, model.getDocumentLength?.() ?? 0) <= 2 * 1024 * 1024
    && (model.getLineCount?.() ?? 0) <= 50000 ? 'yaml' : null;
}

export const isStructuredPreviewEntry = entry => structuredPreviewKind(entry) !== null;

export function primaryStructuredPreviewEntry(session, id = session.activeId) {
  if (session.disposed || session.restoring) return null;
  const entry = session.entries.get(id);
  return isStructuredPreviewEntry(entry) ? entry : null;
}
