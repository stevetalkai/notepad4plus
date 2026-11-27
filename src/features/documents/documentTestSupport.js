import { DocumentSession } from './DocumentSession.js';

export function setup(overrides = {}) {
  let count = 0;
  const released = [];
  const platform = {
    saveDocument: async (request) => ({ id: request.id, name: 'file.txt', path: '/file.txt', encoding: 'utf-8' }),
    openDocuments: async () => ({ documents: [], errors: [] }),
    releaseDocument: async (id) => { released.push(id); },
    restoreOpenTabs: async () => ({ documents: [], activeId: null, warning: null }),
    saveOpenTabs: async () => {},
    ...overrides,
  };
  const createBuffer = ({ text }) => {
    let value = text;
    let version = 1;
    const listeners = new Set();
    return {
      getValue: () => value,
      getAlternativeVersionId: () => version,
      setValue(next) { value = next; version += 1; listeners.forEach((listener) => listener()); },
      undoTo(next, savedVersion) { value = next; version = savedVersion; listeners.forEach((listener) => listener()); },
      onDidChangeContent(listener) { listeners.add(listener); return { dispose: () => listeners.delete(listener) }; },
      dispose() { listeners.clear(); },
    };
  };
  const session = new DocumentSession({ createBuffer, platform, makeId: () => `doc-${++count}` });
  const id = session.newDocument();
  return { session, id, platform, released, buffer: session.getBuffer(id) };
}
