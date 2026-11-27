import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { HTMLPreviewController } from './HTMLPreviewController.js';

export function useHTMLPreview({ session, split, enabled = false, onClose, platform = session.platform }) {
  const holder = useRef(null), latest = useRef(null), splitController = split.controller ?? split;
  latest.current = { onClose };
  const lease = getStableResource(holder, [session, splitController, platform], () => new HTMLPreviewController({
    session, split: splitController, platform, onClose: () => latest.current.onClose?.() }));
  const controller = lease.resource, snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); controller.connect(); return release; }, [lease, controller]);
  useLayoutEffect(() => { controller.setEnabled(enabled); });
  return { controller, ...snapshot };
}
