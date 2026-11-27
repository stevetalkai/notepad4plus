import { openWorkspaceDocument } from '../workspace/openWorkspaceDocument.js';
import { groupForRole, roleForGroup } from './editorGroups.js';

export async function handleGroupAction({ id, explicitId, options, session, split, comparison, workspace, show, notify }) {
  if (id.startsWith('layout-')) { comparison.close(); split.setLayout(id.slice(7)); return true; }
  if (id === 'open-in-group' || id === 'move-tab-next-group') {
    const target = split.resolveTarget(explicitId);
    const group = id === 'open-in-group' ? options.group : groupForRole(target.role ?? 'primary') % 4 + 1;
    comparison.close(); split.openInGroup(target.documentId, group); return true;
  }
  if (id === 'compare-groups' || id === 'swap-groups') {
    const controller = split.controller ?? split;
    const first = controller.documentForRole(roleForGroup(options.first));
    const second = controller.documentForRole(roleForGroup(options.second));
    if (id === 'swap-groups') { comparison.close(); split.swapGroups(options.first, options.second); }
    else if (first && second) {
      if (first === second) notify('app.diff_same_document', {}, 'info');
      else comparison.openGroups(first, second);
    }
    return true;
  }
  if (id !== 'workspace-file-group') return false;
  const original = session.activeId;
  const reservations = session.autoCloseReservedIds ??= new Set();
  if (original) reservations.add(original);
  try {
    const { opened, errors } = await openWorkspaceDocument({ session, workspace, nodeId: options.nodeId });
    if (opened) {
      const documentId = session.activeId;
      comparison.close();
      if (Number(options.group) === 1) split.focus('primary');
      else if ((split.controller ?? split).editable(documentId)) {
        if (session.entries.has(original)) session.activate(original);
        split.openInGroup(documentId, options.group);
      } else {
        split.setLayout('single'); split.focus('primary');
        notify('app.preview_unavailable_in_editor_groups', {}, 'info');
      }
    }
    if (errors.length) await show({ type: 'error', message: errors.map(error => error.detail ?? error.message ?? error.code).join('\n\n') });
  } finally { if (original) reservations.delete(original); }
  return true;
}
