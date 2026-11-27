import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { JSONPreviewController } from './JSONPreviewController.js';

export function useJSONPreview(session) {
  const holder = useRef(null);
  const lease = getStableResource(holder, [session], () => new JSONPreviewController(session));
  const controller = lease.resource;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); controller.connect(); return release; }, [lease, controller]);
  return { ...snapshot, controller };
}
