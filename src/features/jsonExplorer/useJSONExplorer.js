import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { JSONExplorerController } from './JSONExplorerController.js';

export function useJSONExplorer({ session, split, enabled, platform = session.platform }) {
  const holder = useRef(null), splitController = split.controller ?? split;
  const lease = getStableResource(holder, [session, splitController, platform], () =>
    new JSONExplorerController({ session, split: splitController, platform, enabled }));
  const controller = lease.resource;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); controller.connect(); return release; }, [lease, controller]);
  useLayoutEffect(() => { controller.setEnabled(enabled); }, [controller, enabled]);

  return { controller, ...snapshot };
}
