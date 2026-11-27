import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createBuffer } from '../editor/models.js';
import { desktop } from '../../platform/desktop.js';
import { createDocumentResources } from './documentResources.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';

export function useDocuments() {
  const holder = useRef(null);
  const lease = getStableResource(holder, [], () => createDocumentResources({ createBuffer, platform: desktop }));
  const { session } = lease.resource;
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  useEffect(() => {
    const release = lease.retain();
    lease.resource.start();
    return release;
  }, [lease]);
  return { session, ...snapshot, active: snapshot.documents.find((document) => document.id === snapshot.activeId) };
}
