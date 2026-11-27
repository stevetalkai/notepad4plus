import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { getLocale } from '../../i18n/localeStore.js';
import { MarkdownImageController } from './MarkdownImageController.js';

export function useMarkdownImages({ session, split, getBlocked = () => false, notify, platform = session.platform }) {
  const holder = useRef(null), latest = useRef(null), splitController = split.controller ?? split;
  latest.current = { getBlocked, notify };
  const lease = getStableResource(holder, [session, splitController, platform], () => new MarkdownImageController({
    session, split: splitController, platform, getLocale,
    getBlocked: () => latest.current.getBlocked(), notify: (...args) => latest.current.notify?.(...args),
  }));
  const controller = lease.resource, snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useLayoutEffect(() => lease.retain(), [lease]);
  useEffect(() => {
    if (typeof platform.onFilesDropped !== 'function') return undefined;
    let disposed = false, unsubscribe = null;
    Promise.resolve(platform.onFilesDropped(payload => { void controller.handleDrop(payload); }))
      .then(value => { if (disposed) value?.(); else unsubscribe = value; }).catch(() => {});
    return () => { disposed = true; unsubscribe?.(); };
  }, [platform, controller]);
  return { controller, ...snapshot, open: controller.open };
}
