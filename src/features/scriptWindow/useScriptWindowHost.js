import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { ScriptWindowHost } from './ScriptWindowHost.js';
import { scriptWindowFrame } from './scriptWindowFrame.js';

export function useScriptWindowHost({ platform, enabled, scripts, appearance, locale, onError, onQuit }) {
  const latest = useRef(null), holder = useRef(null);
  latest.current = { scripts, appearance, locale, onError, onQuit };
  const lease = getStableResource(holder, [platform], () => new ScriptWindowHost({ platform,
    getScripts: () => latest.current.scripts, getFrame: () => scriptWindowFrame(latest.current),
    onError: error => latest.current.onError(error) }));
  const host = lease.resource;
  host.onMainQuit = () => latest.current.onQuit();
  const state = useSyncExternalStore(host.subscribe, host.getSnapshot);
  useLayoutEffect(() => lease.retain(), [lease]);
  useLayoutEffect(() => {
    if (enabled && scripts.panel.open && !state.active && !state.opening && !state.error) void host.open();
  }, [enabled, scripts.panel.open, state.active, state.opening, state.error, host]);
  useLayoutEffect(() => { if (enabled && state.active) void host.sendFrame(); },
    [enabled, state.active, host, scripts.library, scripts.packages, scripts.share, scripts.saveCopy,
      scripts.demo.snapshot, scripts.panel.busy, scripts.panel.phase, scripts.panel.error, scripts.panel.notice,
      scripts.panel.demoProtected, scripts.panel.canOpenDemo, appearance, locale]);
  return { host, state, ownsPanel: enabled && (state.active || state.opening) };
}
