import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { AnnotationStore } from './AnnotationStore.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';

export function useAnnotations(session, { workspace, platform = session.platform, labels, storage } = {}) {
  const holder = useRef(null);
  const lease = getStableResource(holder, [session, storage, workspace, platform],
    () => new AnnotationStore({ storage, labels }));
  const store = lease.resource;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useLayoutEffect(() => {
    const release = lease.retain();
    const disconnect = store.connect(session, { workspace, platform });
    return () => { disconnect(); release(); };
  }, [lease, store, session, workspace, platform]);
  useLayoutEffect(() => { if (labels) store.setLabels(labels); }, [store, labels]);
  return { store, ...snapshot };
}
