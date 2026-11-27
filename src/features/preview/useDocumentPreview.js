import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { StructuredPreviewController } from '../structuredPreview/StructuredPreviewController.js';
import { primaryPreviewEntry } from './previewTarget.js';

export function useDocumentPreview(session) {
  const holder = useRef(null);
  const lease = getStableResource(holder, [session], () => new StructuredPreviewController(session, primaryPreviewEntry));
  const controller = lease.resource;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); controller.connect(); return release; }, [lease, controller]);
  return { ...snapshot, controller };
}
