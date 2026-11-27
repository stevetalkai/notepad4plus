import { useCallback, useEffect, useRef, useState } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { WorkspaceFileOperations } from './WorkspaceFileOperations.js';
import { WorkspaceRenameOperations } from './WorkspaceRenameOperations.js';
import { WorkspaceTrashOperations } from './WorkspaceTrashOperations.js';
import { workspaceTrashNotice } from './workspaceTrashNotice.js';
import { WorkspaceNodeUtilities } from './WorkspaceNodeUtilities.js';
import { workspaceNodeUtilityKinds, workspaceNodeUtilityNotice } from './workspaceNodeUtilityNotice.js';
import { t, errorMessage } from '../../i18n/zh-Hans.js';

const notices = { created: 'app.created_placeholder', duplicated: 'app.duplicated_to_placeholder',
  createFailed: 'app.could_not_create_file_placeholder', duplicateFailed: 'app.duplicate_failed_placeholder',
  renamed: 'app.renamed_placeholder_to_placeholder', renameFailed: 'app.rename_failed_placeholder' };

export function useWorkspaceFileOperations({ workspace, session }) {
  const [status, setStatus] = useState(null);
  const holder = useRef(null);
  const lease = getStableResource(holder, [workspace, session], () => new WorkspaceFileOperations({ workspace, session,
    onEvent: result => setStatus({ root: workspace.capture(), kind: result.kind, name: result.entry.name }) }));
  const controller = lease.resource;
  useEffect(() => lease.retain(), [lease]);
  const renameHolder = useRef(null);
  const renameLease = getStableResource(renameHolder, [workspace, session], () => new WorkspaceRenameOperations({ workspace, session,
    onEvent: result => setStatus({ root: workspace.capture(), kind: result.kind, oldName: result.oldName, name: result.entry.name }) }));
  useEffect(() => renameLease.retain(), [renameLease]);
  const trashHolder = useRef(null);
  const trashLease = getStableResource(trashHolder, [workspace, session], () => new WorkspaceTrashOperations({ workspace, session,
    onEvent: result => setStatus({ root: workspace.capture(), kind: 'trashed', name: result.entry.name }) }));
  useEffect(() => trashLease.retain(), [trashLease]);
  const utilityHolder = useRef(null);
  const utilityLease = getStableResource(utilityHolder, [workspace], () => new WorkspaceNodeUtilities({ workspace,
    onEvent: result => setStatus(result.kind === 'collapsed' ? null
      : { root: workspace.capture(), kind: result.kind, name: result.entry.name, mode: result.mode }) }));
  useEffect(() => utilityLease.retain(), [utilityLease]);
  const clearStatus = useCallback(() => setStatus(null), []);
  const failed = useCallback((kind, error, root = workspace.capture()) => {
    if (workspace.isCurrent(root)) setStatus({ root, kind, error });
  }, [workspace]);
  const renameWarning = useCallback(result => {
    const root = workspace.capture();
    if (workspace.isCurrent(root)) setStatus({ root, kind: 'renamed', oldName: result.oldName,
      name: result.entry.name, confirmed: result.confirmed, warning: result.errors[0] ?? result.refreshErrors[0], refreshWarning: !result.errors.length });
  }, [workspace]);
  const trashWarning = useCallback(result => {
    const root = workspace.capture();
    if (workspace.isCurrent(root)) setStatus({ root, kind: 'trashed', name: result.entry.name,
      trashed: result.trashed, confirmed: result.confirmed, warning: result.errors[0] ?? result.refreshErrors[0],
      refreshWarning: !result.errors.length });
  }, [workspace]);
  const visible = status && workspace.isCurrent(status.root);
  const isTrash = visible && ['trashed', 'trashFailed'].includes(status.kind);
  const isUtility = visible && workspaceNodeUtilityKinds.has(status.kind);
  const message = visible && !isTrash && !isUtility ? t(notices[status.kind], status.error
    ? { detail: errorMessage(status.error) } : { name: status.name, old: status.oldName, new: status.name }) : null;
  const notice = isTrash ? workspaceTrashNotice(status) : isUtility ? workspaceNodeUtilityNotice(status) : visible && status.confirmed === false ? errorMessage(status.warning)
    : message && status.warning ? `${message} · ${status.refreshWarning ? `${t('app.refresh_file_tree')}: ` : ''}${errorMessage(status.warning)}` : message;
  return { controller, renameController: renameLease.resource, trashController: trashLease.resource, utilityController: utilityLease.resource,
    notice, failed, renameWarning, trashWarning, clearStatus };
}
