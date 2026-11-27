import { useEffect, useRef } from 'react';
import { EDITOR_ROLES } from '../split/editorGroups.js';

export function useRendererViewRecovery({ session, split, comparison, workspace }) {
  const latest = useRef(null);
  latest.current = { split, comparison };
  useEffect(() => {
    const capture = () => {
      const { split, comparison } = latest.current;
      const controller = split.controller ?? split;
      return { layout: split.layout, focusedRole: split.focusedRole,
        groups: Object.fromEntries(EDITOR_ROLES.map(role => [role, controller.documentForRole(role)])),
        groupViews: Object.fromEntries(EDITOR_ROLES.map(role => [role, controller.reference(role)?.current?.saveViewState?.() ?? null])),
        comparison: comparison.comparison ?? null, comparisonMode: comparison.mode,
        comparisonView: session.captureComparisonView?.() ?? null };
    };
    session.captureRendererView = capture;
    return () => { if (session.captureRendererView === capture) session.captureRendererView = null; };
  }, [session]);
  useEffect(() => {
    if (session.restoring) return;
    const saved = session.rendererViewState;
    if (!saved) return;
    if (saved.comparison?.kind === 'workspace' && !workspace.initialized) return;
    session.rendererViewState = null;
    const controller = split.controller ?? split;
    controller.restoredViews = { ...saved.groupViews };
    for (let index = 1; index < EDITOR_ROLES.length; index++) {
      const id = saved.groups?.[EDITOR_ROLES[index]];
      if (session.entries.has(id)) controller.openInGroup(id, index + 1);
    }
    if (saved.layout) controller.setLayout(saved.layout);
    for (const role of EDITOR_ROLES) controller.restoreGroupView?.(role);
    controller.focus(saved.focusedRole ?? 'primary');
    if (saved.comparison) {
      const restored = { ...saved.comparison, editorViewState: saved.comparisonView };
      if (restored.kind === 'workspace' && workspace.restored && workspace.root?.id === restored.workspaceId) {
        restored.workspaceGeneration = workspace.root.generation;
      }
      comparison.restore(restored, saved.comparisonMode);
    }
  }, [session, session.restoring, split.controller, comparison.restore, workspace.initialized, workspace.restored, workspace.root]);
  useEffect(() => { session.requestRendererCheckpoint?.(); },
    [session, split.layout, split.focusedRole, split.secondaryId, split.tertiaryId, split.quaternaryId, comparison.comparison, comparison.mode]);
}
