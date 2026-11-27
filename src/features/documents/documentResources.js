import { DocumentSession } from './DocumentSession.js';
import { SessionPersistence } from './SessionPersistence.js';
import { RendererCheckpoint } from './RendererCheckpoint.js';

export function createDocumentResources({ createBuffer, platform }) {
  const session = new DocumentSession({ createBuffer, platform, restoring: true });
  session.newDocument({ welcome: true });
  const persistence = new SessionPersistence(session);
  const checkpoint = new RendererCheckpoint(session);
  session.requestRendererCheckpoint = checkpoint.request;
  session.flushRecovery = () => Promise.all([persistence.flush(), checkpoint.flush()]);
  let started = false;
  return {
    session, persistence,
    start() {
      if (started || session.disposed) return;
      started = true;
      session.restoreOpenTabs().then(() => { if (!session.disposed) { persistence.start(); checkpoint.start(); } });
      session.refreshRecent();
    },
    dispose() { persistence.dispose(); checkpoint.dispose(); session.dispose(); },
  };
}
