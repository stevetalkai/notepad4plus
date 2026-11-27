import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { monaco } from '../editor/runtime.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { XMLValidationController } from './XMLValidationController.js';

export function useXMLValidation({ session, split, getBlocked = () => false, platform = session.platform }) {
  const holder = useRef(null), latest = useRef(null), splitController = split.controller ?? split;
  latest.current = { getBlocked };
  const lease = getStableResource(holder, [session, splitController, platform], () => new XMLValidationController({
    session, split: splitController, monaco, platform, getBlocked: () => latest.current.getBlocked(),
  }));
  const controller = lease.resource;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); controller.connect(); return release; }, [lease, controller]);
  useLayoutEffect(() => { controller.reconcile(); });
  return { controller, snapshot, actions: { setMode: controller.setMode, choose: controller.choose,
    clearRule: controller.clearRule, validate: controller.validate, reveal: controller.reveal } };
}
