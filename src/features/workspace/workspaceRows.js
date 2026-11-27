export const WORKSPACE_ROW_HEIGHT = 24;

export function workspaceRows({ root, directories, expanded }) {
  if (!root) return [];
  const rows = [];
  const visit = (directoryId, depth) => {
    const directory = directories[directoryId];
    for (const [index, node] of (directory?.entries ?? []).entries()) {
      rows.push({ ...node, kind: 'node', depth, parentId: directoryId,
        position: index + 1, siblings: directory.total });
      if (node.isDirectory && expanded.has(node.id)) visit(node.id, depth + 1);
    }
    const kind = directory?.loading ? 'loading' : directory?.error ? 'error'
      : directory?.hasMore ? 'more' : directory?.loaded && !directory.entries.length ? 'empty' : null;
    if (kind) rows.push({ id: `footer:${directoryId}`, kind, depth, directoryId,
      parentId: directoryId, error: directory?.error });
  };
  visit(root.rootId, 0);
  return rows;
}

export const workspaceRowInteractive = row => row && ['node', 'more', 'error'].includes(row.kind);

export function workspaceTreeKey(rows, selectedId, expanded, key) {
  const choices = rows.filter(workspaceRowInteractive);
  if (!choices.length) return null;
  const selected = rows.find(row => row.id === selectedId) ?? choices[0];
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const index = rows.indexOf(selected);
    const candidates = key === 'ArrowDown' ? rows.slice(index + 1) : rows.slice(0, index).reverse();
    const next = candidates.find(workspaceRowInteractive) ?? selected;
    return { type: 'select', id: next.id };
  }
  if (key === 'Home' || key === 'End') return { type: 'select', id: choices[key === 'Home' ? 0 : choices.length - 1].id };
  if (key === 'Enter' || key === ' ') return workspaceRowInteractive(selected) ? { type: 'activate', id: selected.id } : null;
  if (key === 'ArrowRight' && selected.isDirectory) {
    if (!expanded.has(selected.id)) return { type: 'activate', id: selected.id };
    const child = choices.find(row => row.parentId === selected.id);
    return child ? { type: 'select', id: child.id } : null;
  }
  if (key === 'ArrowLeft') {
    if (selected.isDirectory && expanded.has(selected.id)) return { type: 'activate', id: selected.id };
    if (choices.some(row => row.id === selected.parentId)) return { type: 'select', id: selected.parentId };
  }
  return null;
}

export function workspaceRowWindow(count, scrollTop, height, overscan = 8) {
  const first = Math.max(0, Math.floor(scrollTop / WORKSPACE_ROW_HEIGHT) - overscan);
  const end = Math.min(count, Math.ceil((scrollTop + Math.max(height, 1)) / WORKSPACE_ROW_HEIGHT) + overscan);
  return { first: Math.min(first, end), end, height: count * WORKSPACE_ROW_HEIGHT };
}
