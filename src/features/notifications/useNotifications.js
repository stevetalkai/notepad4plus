import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { NotificationStore } from './NotificationStore.js';

export function useNotifications({ session }) {
  const holder = useRef(null);
  const lease = getStableResource(holder, [session], () => new NotificationStore({ session }));
  const store = lease.resource;
  const { current } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); store.connect(); return release; }, [lease, store]);
  return { store, current, dismiss: store.dismiss, replacementCompleted: store.replacementCompleted };
}
