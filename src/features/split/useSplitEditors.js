import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { SplitEditors } from './SplitEditors.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';

export function useSplitEditors(session) {
  const holder = useRef(null);
  const lease = getStableResource(holder, [session], () => new SplitEditors(session));
  const controller = lease.resource;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  useLayoutEffect(() => {
    const release = lease.retain();
    controller.connect();
    return () => { controller.disconnect(); release(); };
  }, [lease, controller]);
  // Child editors have installed their models before the parent layout effects run.
  useLayoutEffect(() => { controller.flushFocus(); },
    [controller, snapshot.focusRequest, snapshot.primaryId, snapshot.secondaryId, snapshot.tertiaryId, snapshot.quaternaryId, session.restoring]);
  return { ...snapshot, controller, primaryEditor: controller.primaryEditor, secondaryEditor: controller.secondaryEditor,
    tertiaryEditor: controller.tertiaryEditor, quaternaryEditor: controller.quaternaryEditor,
    documentForRole: controller.documentForRole, reference: role => controller.reference(role),
    setLayout: controller.setLayout, openInGroup: controller.openInGroup, swapGroups: controller.swapGroups,
    onReady: controller.onReady, onFocus: controller.onFocus,
    open: controller.open, close: controller.close, swap: controller.swap,
    focus: controller.focus, navigatePrimary: controller.navigatePrimary,
    resolveTarget: controller.resolveTarget, flushFocus: controller.flushFocus };
}
