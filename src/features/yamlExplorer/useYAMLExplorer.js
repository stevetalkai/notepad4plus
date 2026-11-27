import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { YAMLExplorerController } from './YAMLExplorerController.js';

export function useYAMLExplorer({ session, split, enabled, platform = session.platform }) {
  const ref = useRef(null), splitController = split.controller ?? split;
  const lease = getStableResource(ref, [session, splitController, platform], () =>
    new YAMLExplorerController({ session, split: splitController, platform, enabled }));
  const controller = lease.resource;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); controller.connect(); return release; }, [lease, controller]);
  useLayoutEffect(() => { controller.setEnabled(enabled); }, [controller, enabled]);

  return { controller, ...snapshot };
}
