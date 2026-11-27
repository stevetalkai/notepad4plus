import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AutoSaveCoordinator, DEFAULT_AUTO_SAVE_INTERVAL } from './AutoSaveCoordinator.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';

export function useAutoSave(session, autoSaveInterval = DEFAULT_AUTO_SAVE_INTERVAL) {
  const holder = useRef(null);
  const lease = getStableResource(holder, [session], () => new AutoSaveCoordinator(session));
  const coordinator = lease.resource;
  const snapshot = useSyncExternalStore(coordinator.subscribe, coordinator.getSnapshot);
  useEffect(() => { const release = lease.retain(); coordinator.start(); return release; }, [lease, coordinator]);
  useEffect(() => { coordinator.setInterval(autoSaveInterval); }, [coordinator, autoSaveInterval]);
  return snapshot;
}
