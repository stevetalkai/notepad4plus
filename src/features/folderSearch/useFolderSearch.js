import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { FolderSearchStore } from './FolderSearchStore.js';

export function useFolderSearch({ workspaceStore, documentSession, platform = documentSession.platform, openResult }) {
  const latest = useRef({ openResult }); latest.current = { openResult };
  const holder = useRef(null);
  const lease = getStableResource(holder, [workspaceStore, documentSession, platform], () => new FolderSearchStore({
    workspaceStore, documentSession, platform,

    openResult: request => latest.current.openResult?.(request),
  }));
  const store = lease.resource;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); store.connect(); return release; }, [lease, store]);

  return { store, ...snapshot };
}
