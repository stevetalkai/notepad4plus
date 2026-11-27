import { useEffect, useSyncExternalStore } from 'react';
import { getLocaleSnapshot, refreshSystemLocale, subscribeLocale } from './localeStore.js';

export function useLocale() {
  const snapshot = useSyncExternalStore(subscribeLocale, getLocaleSnapshot, getLocaleSnapshot);
  useEffect(() => {
    globalThis.addEventListener?.('languagechange', refreshSystemLocale);
    return () => globalThis.removeEventListener?.('languagechange', refreshSystemLocale);
  }, []);
  return snapshot.locale;
}
