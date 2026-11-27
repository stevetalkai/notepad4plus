// Source: fixed main de52d696, EditorViewModel.swift:9385-9399. JSON
// previews follow the primary document; a secondary editor cannot supply it.
export function isJSONPreviewEntry(entry) {
  const model = entry?.buffer;
  if (!model || model.isDisposed?.() || model.performanceLarge) return false;
  const language = model.requestedLanguage ?? model.getLanguageId?.();
  const supported = /\.json[5c]?$/iu.test(entry.metadata.name) || ['json', 'json5'].includes(language);
  return supported && Math.max(model.getValueLength?.() ?? 0, model.getDocumentLength?.() ?? 0) <= 2 * 1024 * 1024
    && (model.getLineCount?.() ?? 0) <= 50000;
}

export function primaryJSONPreviewEntry(session, id = session.activeId) {
  if (session.disposed || session.restoring) return null;
  const entry = session.entries.get(id);
  return isJSONPreviewEntry(entry) ? entry : null;
}
