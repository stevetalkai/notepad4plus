import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { EditorSearchController } from './EditorSearchController.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { closeBuiltinFindWidgets } from './closeBuiltinFindWidgets.js';

export function useEditorSearch({ session, split, runtime, onReplacementCompleted }) {
  const callbacks = useRef(null), holder = useRef(null);
  callbacks.current = { split, onReplacementCompleted };
  const lease = getStableResource(holder, [session], () => new EditorSearchController({ session,
    getTarget: () => callbacks.current.split.resolveTarget(),
    getBlocked: () => runtime.current.blocked,

    storage: safeStorage(), onExtracted: () => callbacks.current.split.focus('primary'), captureInputFocus: captureSearchInputFocus,
    prepareOpen: target => closeBuiltinFindWidgets({ session, split: callbacks.current.split.controller, target }),
    onReplacementCompleted: result => callbacks.current.onReplacementCompleted?.(result) }));
  const controller = lease.resource;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); controller.connect(); return release; }, [lease, controller]);
  useLayoutEffect(() => { controller.reconcile(); });
  return { controller, snapshot };
}

function safeStorage() { try { return window.localStorage; } catch { return null; } }
function captureSearchInputFocus() {
  const input = document.activeElement;
  if (!input?.matches('.editor-search-panel input, .editor-search-panel button')) return null;
  const start = input.selectionStart, end = input.selectionEnd, direction = input.selectionDirection;
  return () => {
    if (!input.isConnected || input.disabled) return;
    input.focus({ preventScroll: true }); input.setSelectionRange?.(start, end, direction);
  };
}
