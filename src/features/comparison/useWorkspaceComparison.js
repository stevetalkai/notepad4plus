import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { WorkspaceComparisonController } from './WorkspaceComparisonController.js';

export function useWorkspaceComparison(workspace, comparison) {
  const holder = useRef(null);
  const lease = getStableResource(holder, [workspace], () => new WorkspaceComparisonController({ workspace }));
  const controller = lease.resource;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useEffect(() => lease.retain(), [lease]);
  const open = useCallback((nodeId) => comparison.openWorkspace((isCurrent) => controller.capture(nodeId, { isCurrent })),
    [controller, comparison.openWorkspace]);
  return { controller, ...snapshot, mark: controller.mark, open };
}
