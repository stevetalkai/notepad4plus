import { useEffect, useRef } from 'react';
import { ExternalMonitor } from './ExternalMonitor.js';

export function useExternalChanges(session, paused) {
  const pause = useRef(paused);
  pause.current = paused;
  useEffect(() => {
    const monitor = new ExternalMonitor(session, () => pause.current);
    monitor.start();
    return () => monitor.dispose();
  }, [session]);
}
