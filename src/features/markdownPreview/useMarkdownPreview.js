import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { MarkdownPreviewController } from './MarkdownPreviewController.js';

export function useMarkdownPreview({ session, split, getBlocked = () => false, enabled = false, onClose, onCopied, platform = session.platform }) {
  const holder = useRef(null), latest = useRef(null), splitController = split.controller ?? split;
  latest.current = { getBlocked, onClose, onCopied };
  const lease = getStableResource(holder, [session, splitController, platform], () => new MarkdownPreviewController({
    session, split: splitController, platform, enabled, getBlocked: () => latest.current.getBlocked(), onClose: () => latest.current.onClose?.(),
    onCopied: () => latest.current.onCopied?.(),
  }));
  const controller = lease.resource, snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); controller.connect(); return release; }, [lease, controller]);
  useLayoutEffect(() => { controller.setEnabled(enabled); controller.reconcile(); });
  return { controller, ...snapshot };
}
