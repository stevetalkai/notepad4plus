export function adjacentBookmark(items, target, direction, locale, selected) {
  if (!items.length) return null;
  const compare = new Intl.Collator(locale, { numeric: true, sensitivity: 'variant' }).compare;
  const path = (item) => item.relativePath ?? item.path ?? '';
  const sorted = [...items].sort((a, b) => compare(path(a), path(b)) || a.line - b.line);
  const selectedIndex = selected ? sorted.findIndex(item => item.line === selected.line
    && (item.documentId && item.documentId === selected.documentId || item.path && item.path === selected.path)) : -1;
  if (selectedIndex >= 0) return sorted[(selectedIndex + direction + sorted.length) % sorted.length];
  const current = sorted.find(item => item.documentId === target.documentId || (target.path && item.path === target.path));
  // An outside file or a draft has no place in this folder's ordered records.
  if (!current && !target.relativePath) return direction > 0 ? sorted[0] : sorted.at(-1);
  const anchor = { ...(current ?? target), line: target.line };
  const after = (item) => compare(path(item), path(anchor)) || item.line - anchor.line;
  return direction > 0 ? sorted.find(item => after(item) > 0) ?? sorted[0]
    : [...sorted].reverse().find(item => after(item) < 0) ?? sorted.at(-1);
}
