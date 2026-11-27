import { EDITOR_ROLES as roles, layoutRoles } from './editorGroups.js';

export function isEditorTargetValid(session, target) {
  const entry = session.entries.get(target?.documentId);
  const model = target?.editor?.getModel();
  return !session.disposed && !session.restoring && !!entry && !!model
    && !model.isDisposed?.() && model === entry.buffer
    && (!target.model || target.model === model);
}

export function resolveEditorTarget(split, explicitId) {
  const { session, primaryEditor, secondaryEditor, secondaryId, focusedRole } = split;
  const visible = layoutRoles(split.layout ?? (secondaryId ? 'columns' : 'single'));
  const documentForRole = role => role === 'primary' ? session.activeId : split[`${role}Id`];
  const currentRole = visible.includes(focusedRole) && session.entries.has(documentForRole(focusedRole)) ? focusedRole : 'primary';
  const documentId = explicitId === undefined
    ? documentForRole(currentRole)
    : explicitId;
  const model = session.entries.get(documentId)?.buffer ?? null;
  const editors = Object.fromEntries(roles.map(role => [role, split[`${role}Editor`]?.current]));
  const documents = Object.fromEntries(roles.map(role => [role, documentForRole(role)]));
  const order = [currentRole, ...roles.filter((role) => role !== currentRole)];
  const role = order.find((candidate) => visible.includes(candidate) && documents[candidate] === documentId && model
    && !model.isDisposed?.() && editors[candidate]?.getModel() === model) ?? null;
  return { documentId, model, role, editor: role ? editors[role] : null };
}
