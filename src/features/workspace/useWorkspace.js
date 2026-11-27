import { useEffect, useRef, useSyncExternalStore } from 'react';
import { desktop } from '../../platform/desktop.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { WorkspaceStore } from './WorkspaceStore.js';

export function useWorkspace({ platform = desktop } = {}) {
  const holder = useRef(null);
  const lease = getStableResource(holder, [platform], () => new WorkspaceStore({ platform }));
  const store = lease.resource;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => {
    const release = lease.retain();
    store.initialize();
    return release;
  }, [lease, store]);
  return { store, ...snapshot };
}
