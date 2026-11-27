import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { WorkspaceLocatorStore } from './WorkspaceLocatorStore.js';

export function useWorkspaceLocator(workspace) {
  const holder = useRef(null);
  const lease = getStableResource(holder, [workspace], () => new WorkspaceLocatorStore(workspace));
  const store = lease.resource;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => { const release = lease.retain(); void store.initialize(); return release; }, [lease, store]);
  return { store, ...snapshot };
}
