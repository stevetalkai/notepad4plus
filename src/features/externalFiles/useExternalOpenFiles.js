import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { ExternalOpenFilesController } from './ExternalOpenFilesController.js';

export function useExternalOpenFiles({ session, packageController, getBlocked, onError, onDocumentOpening, onDocumentOpened, openWorkspace, onNotice }) {
  const callbacks = useRef(null), holder = useRef(null);
  callbacks.current = { getBlocked, onError, onDocumentOpening, onDocumentOpened, openWorkspace, onNotice };
  const lease = getStableResource(holder, [session, packageController], () => new ExternalOpenFilesController({
    session, packageController, getBlocked: () => callbacks.current.getBlocked(),
    onError: error => callbacks.current.onError(error), onDocumentOpening: () => callbacks.current.onDocumentOpening?.(),
    onDocumentOpened: () => callbacks.current.onDocumentOpened?.(),
    openWorkspace: id => callbacks.current.openWorkspace(id),
    onNotice: (key, params) => callbacks.current.onNotice?.(key, params),
  }));
  const controller = lease.resource;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  useLayoutEffect(() => { const release = lease.retain(); void controller.connect(); return release; }, [lease, controller]);
  useLayoutEffect(() => { controller.reconcile(); });
  return { controller, ...snapshot };
}
