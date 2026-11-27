import { useRef, useSyncExternalStore } from 'react';
import { createSnippetStore } from './snippetStore.js';

function browserStorage() {
  try { return window.localStorage; } catch { return null; }
}

export function useSnippets(storage) {
  const actualStorage = storage === undefined ? browserStorage() : storage;
  const holder = useRef(null);
  if (!holder.current || holder.current.storage !== actualStorage) {
    holder.current = { storage: actualStorage, store: createSnippetStore(actualStorage) };
  }
  const store = holder.current.store;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return { ...snapshot, add: store.add, update: store.update, remove: store.remove };
}
