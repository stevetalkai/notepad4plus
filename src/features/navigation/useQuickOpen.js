import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { QuickOpenStore } from './QuickOpenStore.js';

export function useQuickOpen(session) {
  const holder = useRef(null);
  const lease = getStableResource(holder, [session], () => new QuickOpenStore(session));
  const store = lease.resource;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => lease.retain(), [lease]);
  return { store, ...snapshot };
}
