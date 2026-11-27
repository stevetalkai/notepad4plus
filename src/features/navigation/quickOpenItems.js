import { unicodeCaseInsensitiveContains } from './unicodeCaseFold.js';

// Path equality remains the existing file identity rule. Folding is only for
// search text, never for deciding whether two native files are the same file.
export function buildQuickOpenItems({ documents = [], recent = [], query = '' } = {}) {
  if (typeof query !== 'string') throw new TypeError('query must be a string');
  const openedPaths = new Set(documents.map((document) => document.path).filter(Boolean));
  const matches = (name, path) => query === '' || unicodeCaseInsensitiveContains(name ?? '', query)
    || !!path && unicodeCaseInsensitiveContains(path, query);
  const items = [];
  for (const document of documents) {
    if (!matches(document.name, document.path)) continue;
    items.push({ type: 'open', group: 'tabs', id: document.id,
      name: document.name, path: document.path ?? null });
  }
  for (const file of recent) {
    if (openedPaths.has(file.path) || !matches(file.name, file.path)) continue;
    items.push({ type: 'recent', group: 'recent', id: file.id, name: file.name, path: file.path });
  }
  return items;
}
