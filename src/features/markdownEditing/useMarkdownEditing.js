import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { MarkdownEditingController } from './MarkdownEditingController.js';

export function useMarkdownEditing({ session, split, getBlocked = () => false, onEdited, onInspect, externalActions = {} }) {
  const holder = useRef(null), latest = useRef(null), splitController = split.controller ?? split;
  latest.current = { getBlocked, onEdited, onInspect, externalActions };
  const lease = getStableResource(holder, [session, splitController], () => new MarkdownEditingController({ session, split: splitController,
    getBlocked: () => latest.current.getBlocked(), onEdited: target => latest.current.onEdited?.(target),
    onInspect: onInspect ? target => latest.current.onInspect?.(target) : undefined, getExternalActions: () => latest.current.externalActions }));
  const controller = lease.resource, snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); controller.connect(); return release; }, [lease, controller]);
  useLayoutEffect(() => { controller.reconcile(); });
  return { controller, ...snapshot, dialogOpen: !!(snapshot.linkDialog || snapshot.tableDialog) };
}
