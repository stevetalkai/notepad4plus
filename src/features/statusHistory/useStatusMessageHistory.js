import { useEffect, useRef, useSyncExternalStore } from 'react';
import { t } from '../../i18n/zh-Hans.js';
import { StatusMessageHistoryStore } from './StatusMessageHistoryStore.js';

export function useStatusMessageHistory({ notice, notification }) {
  const holder = useRef(null);
  holder.current ??= new StatusMessageHistoryStore();
  const store = holder.current;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => { if (notice) store.record(notice); }, [store, notice]);
  useEffect(() => {
    if (notification) store.record(t(notification.localizationKey, notification.params));
  }, [store, notification?.id]);
  return { store, ...snapshot };
}
