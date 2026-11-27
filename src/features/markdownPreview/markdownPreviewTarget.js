// Markdown has no JSON/YAML size or line threshold in fixed main.
export function isMarkdownPreviewEntry(entry) {
  const model = entry?.buffer;
  if (!model || model.isDisposed?.()) return false;
  const language = model.requestedLanguage ?? model.getLanguageId?.();
  return ['markdown', 'mdx'].includes(language) || /\.(?:md|mdx|markdown)$/iu.test(entry.metadata?.name ?? '');
}

export function primaryMarkdownPreviewEntry(session, id = session.activeId) {
  if (session.disposed || session.restoring) return null;
  const entry = session.entries.get(id);
  return isMarkdownPreviewEntry(entry) ? entry : null;
}

export const markdownModelVersion = model => model.getVersionId?.() ?? model.getAlternativeVersionId();
