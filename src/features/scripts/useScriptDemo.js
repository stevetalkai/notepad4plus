import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { ScriptDemoController } from './ScriptDemoController.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';

export function useScriptDemo({ session, getBlocked, onSampleOpened }) {
  const holder = useRef(null), callbacks = useRef(null);
  callbacks.current = { getBlocked, onSampleOpened };
  const lease = getStableResource(holder, [session], () => new ScriptDemoController({ session,
    getBlocked: () => callbacks.current.getBlocked(),
    onSampleOpened: id => callbacks.current.onSampleOpened?.(id) }));
  const controller = lease.resource;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  useLayoutEffect(() => lease.retain(), [lease]);
  return { controller, snapshot, actions: { close: controller.close, run: controller.run,
    selectDetail: controller.selectDetail, openSample: controller.openSample,
    copyOriginal: controller.copyOriginal, copyOutput: controller.copyOutput, fail: controller.fail } };
}
