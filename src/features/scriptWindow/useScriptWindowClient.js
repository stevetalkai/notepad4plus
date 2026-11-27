import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { ScriptWindowClient } from './ScriptWindowClient.js';

export function useScriptWindowClient(platform) {
  const holder = useRef(null);
  const lease = getStableResource(holder, [platform], () => new ScriptWindowClient(platform));
  const client = lease.resource;
  const snapshot = useSyncExternalStore(client.subscribe, client.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); void client.connect(); return release; }, [lease, client]);
  return { client, ...snapshot };
}
