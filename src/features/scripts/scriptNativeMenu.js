import { useEffect, useRef } from 'react';
import { t } from '../../i18n/zh-Hans.js';
import { getShortcutPinnedScripts } from './scriptPinning.js';
import { scriptPluginName } from './scriptPluginPresentation.js';
import { scriptShortcutLabel } from '../../platform/scriptShortcuts.js';

export function scriptNativeMenuEntries(library, ready, running, platformName = '') {
  if (!library.ready || !library.version) return [];
  return getShortcutPinnedScripts(library.plugins).map(plugin => ({ slot: plugin.shortcutSlot,
    scriptId: plugin.id, version: library.version,
    // Native menu titles are a single bounded line; stored names are unchanged.
    title: Array.from(t('app.pinned_script_with_shortcut', { name: scriptPluginName(plugin, t),
      shortcut: scriptShortcutLabel(plugin.shortcutSlot, platformName) }).replace(/\p{Cc}/gu, ' ')).slice(0, 512).join(''),
    enabled: !!ready && !running && plugin.isEnabled,
  }));
}

// Serialize native updates so a delayed old menu cannot replace a newer one.
export function useScriptNativeMenu({ platform, library, ready, running, locale, onError }) {
  const queue = useRef(Promise.resolve()), error = useRef(onError), reported = useRef(null);
  error.current = onError;
  const serialized = JSON.stringify(scriptNativeMenuEntries(library, ready, running, navigator.platform));
  // An error dialog changes readiness and therefore enabled flags. Report one
  // failed menu revision once, rather than reopening it on every dialog close.
  const revision = JSON.stringify([locale, JSON.parse(serialized).map(({ enabled, ...entry }) => entry)]);
  useEffect(() => {
    if (!platform.setScriptMenu) return;
    let disposed = false;
    queue.current = queue.current.catch(() => {}).then(async () => {
      if (!disposed) {
        await platform.setScriptMenu(JSON.parse(serialized));
        reported.current = null;
      }
    }).catch(failure => {
      if (!disposed && reported.current !== revision) {
        reported.current = revision;
        error.current(failure);
      }
    });
    return () => { disposed = true; };
  }, [platform, serialized, locale]);
}
