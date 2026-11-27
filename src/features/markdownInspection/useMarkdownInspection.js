import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { MarkdownInspectionController } from './MarkdownInspectionController.js';

export function useMarkdownInspection({ session, split, platform = session.platform, getBlocked = () => false }) {
  const holder = useRef(null), latest = useRef(null), splitController = split.controller ?? split;
  latest.current = getBlocked;
  const lease = getStableResource(holder, [session, splitController, platform], () => new MarkdownInspectionController({
    session, split: splitController, platform, getBlocked: () => latest.current(),
  }));
  const controller = lease.resource, snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); controller.connect(); return release; }, [lease, controller]);
  useLayoutEffect(controller.reconcile);
  return { controller, ...snapshot };
}
