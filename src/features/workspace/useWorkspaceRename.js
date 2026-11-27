import { useEffect, useState } from 'react';

// An input belongs to the exact tree node shown when Rename was selected.
// Refreshing, replacing the root or hiding that row cancels its unfinished name.
export function useWorkspaceRename({ workspace, rendered, busy, onAction, restoreFocus }) {
  const [editing, setEditing] = useState(null);
  const current = target => target && !busy && workspace.store.isCurrent(target.root)
    && workspace.store.getNode(target.node.id) === target.node
    && workspace.store.treeGeneration === target.treeGeneration
    && rendered.some(row => row.id === target.node.id);
  const visible = current(editing) ? editing : null;
  useEffect(() => { if (editing && !visible) setEditing(null); }, [editing, visible]);
  const begin = target => {
    if (!current(target)) return;
    setEditing({ ...target, value: target.node.name });
  };
  const finish = commit => {
    const captured = current(editing) ? editing : null;
    setEditing(null);
    if (!captured) return;
    restoreFocus();
    const newName = captured.value.trim();
    if (commit && newName && newName !== captured.node.name) {
      onAction('workspace-rename', undefined, { nodeId: captured.node.id, newName, target: captured });
    }
  };
  return { editing: visible, begin, cancel: () => finish(false), commit: () => finish(true),
    change: value => setEditing(previous => previous && { ...previous, value }) };
}
