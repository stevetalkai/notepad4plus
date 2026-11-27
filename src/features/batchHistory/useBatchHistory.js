import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { BatchHistoryStore } from './BatchHistoryStore.js';

export function useBatchHistory({ workspace, documentSession, execution, additionalExecution = false, onRestored }) {
  const latest = useRef(onRestored); latest.current = onRestored;
  const holder = useRef(null);
  const lease = getStableResource(holder, [workspace, documentSession], () => new BatchHistoryStore({ workspace, documentSession,
    folderSearch: execution.store.folderSearch, onRestored: request => latest.current?.(request) }));
  const store = lease.resource;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); store.connect(); return release; }, [lease, store]);
  useLayoutEffect(() => { store.setBlocked(execution.executing || additionalExecution); }, [store, execution.executing, additionalExecution]);
  useLayoutEffect(() => { store.noteExecution(execution.executionResult); }, [store, execution.executionResult, execution.executing]);
  return { store, ...snapshot };
}
