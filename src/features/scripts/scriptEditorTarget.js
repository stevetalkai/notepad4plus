// Resolve the role captured for a script, never whichever pane later has focus.
export function scriptEditorTarget(session, split, role) {
  const controller = split.controller ?? split;
  if (!role) return split.resolveTarget?.() ?? controller.resolveTarget?.() ?? scriptEditorTarget(session, split, 'primary');
  const external = controller.commandTargetProvider?.(role);
  if (external?.role === role) return external;
  const documentId = controller.documentForRole?.(role) ?? (role === 'primary' ? session.activeId : controller.getSnapshot()[`${role}Id`]);
  const editor = (split[`${role}Editor`] ?? controller.reference?.(role))?.current;
  const model = session.entries.get(documentId)?.buffer ?? null;
  return { documentId, editor, model, role };
}
