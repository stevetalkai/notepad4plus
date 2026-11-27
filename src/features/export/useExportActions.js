import { useRef } from 'react';
import { createExportActions } from './exportActions.js';

// One export handler per document session; the language is read when an export starts.
export function useExportActions({ session, show, notify, locale }) {
  const latest = useRef(null);
  latest.current = { locale, notify };
  const holder = useRef(null);
  if (holder.current?.session !== session) {
    holder.current = { session, actions: createExportActions({ session, show,
      notify: (...args) => latest.current.notify(...args),
      getLocale: () => latest.current.locale }) };
  }
  return holder.current.actions;
}
