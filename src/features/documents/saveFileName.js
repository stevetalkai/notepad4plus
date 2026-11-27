// Only suggest special build filenames for an unsaved document. The document's
// real name/path changes after the native save dialog succeeds.
export function suggestedSaveFileName(entry) {
  if (entry.metadata.path) return entry.metadata.name;
  const language = entry.buffer.preferredLanguage ?? entry.buffer.requestedLanguage ?? entry.buffer.getLanguageId?.();
  if (language === 'makefile') return 'Makefile';
  if (language === 'cmake') return 'CMakeLists.txt';
  if (language === 'markdown' && !/\.md(?:own|x)?$/i.test(entry.metadata.name)) return `${entry.metadata.name}.md`;
  return entry.metadata.name;
}
