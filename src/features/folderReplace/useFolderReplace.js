import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { FolderReplaceStore } from './FolderReplaceStore.js';

export function useFolderReplace({ folderSearch, documentSession, platform = documentSession.platform,
  temporarilyHidden = false }) {
  const searchStore = folderSearch.store ?? folderSearch, holder = useRef(null);
  const lease = getStableResource(holder, [searchStore, documentSession, platform], () => new FolderReplaceStore({
    folderSearch: searchStore, documentSession, platform, temporarilyHidden,
  }));
  const store = lease.resource;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); store.connect(); return release; }, [lease, store]);
  useLayoutEffect(() => { store.setTemporarilyHidden(temporarilyHidden); }, [store, temporarilyHidden]);
  return { store, ...snapshot };
}
