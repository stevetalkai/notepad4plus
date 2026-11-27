// A completed disk creation must not take focus from a newer document action.
// Publications that only update recent files or external warnings remain valid.
export function captureWorkspaceFileIntent(session) {
  const activeId = session.activeId;
  const entries = [...session.entries].map(([id, entry]) => ({ id, entry, buffer: entry.buffer,
    revision: entry.metadata.revision, path: entry.metadata.path, version: entry.metadata.version,
    saving: entry.metadata.saving }));
  const unchanged = () => {
    const current = [...session.entries];
    return !session.disposed && !session.restoring && session.activeId === activeId
    && current.length === entries.length && entries.every((target, index) => {
      const [id, entry] = current[index];
      return id === target.id && entry === target.entry && entry.buffer === target.buffer
        && entry.metadata.revision === target.revision && entry.metadata.path === target.path
        && entry.metadata.version === target.version && entry.metadata.saving === target.saving;
    });
  };
  let changed = !unchanged();
  const unsubscribe = session.subscribe(() => { if (!unchanged()) changed = true; });
  return { isCurrent: () => !changed && unchanged(), dispose: unsubscribe };
}
