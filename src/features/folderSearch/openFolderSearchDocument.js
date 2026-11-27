import { openIndexedWorkspaceDocument } from '../workspace/openIndexedWorkspaceDocument.js';

// Reuse the existing opener's dirty-buffer, reload and unclaimed-handle rules.
export async function openFolderSearchDocument({ session, workspace, split, comparison,
  workspaceId, searchId, group, match, root = workspace.capture(), isCurrent = () => true, onReveal }) {
  const current = () => !session.disposed && (root?.detached || workspace.isCurrent(root)) && root.id === workspaceId && isCurrent();
  if (!current()) return false;
  if (!searchId || !group?.id || !group.path || !match?.id || !Number.isInteger(match.lineNumber) || match.lineNumber < 1
    || !Number.isInteger(match.startColumn) || !Number.isInteger(match.endColumn)
    || match.startColumn < 0 || match.endColumn < match.startColumn) throw { code: 'workspaceSearchUnavailable' };
  let result;
  try {
    result = await openIndexedWorkspaceDocument({ session, workspace: root.detached ? { isCurrent: candidate => candidate === root && current() } : workspace,
      file: { id: group.id, path: group.path, name: group.fileName }, expectedRoot: root, isCancelled: () => !current(),
      openFile: () => session.platform.openWorkspaceSearchResult({ workspaceId, searchId, matchId: match.id }),
    });
  } catch (error) { if (!current()) return false; throw error; }
  if (!current()) return false;
  if (result?.errors?.length) throw result.errors[0];
  if (!result?.opened) return false;
  const id = session.activeId, entry = session.entries.get(id), model = entry?.buffer;
  if (!entry || entry.metadata.path !== group.path || model?.isDisposed?.()) return false;
  const canNavigate = () => current() && session.activeId === id && session.entries.get(id) === entry
    && entry.buffer === model && entry.metadata.path === group.path;
  comparison?.close();
  if (!canNavigate()) return false;
  return split.navigatePrimary(id, match.lineNumber, { startColumn: match.startColumn,
    endColumn: match.endColumn, isCurrent: canNavigate, onReveal: (editor, buffer, selection) => {
      if (canNavigate()) onReveal?.(editor, buffer, selection);
    } });
}
