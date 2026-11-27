import { createDefaultSnippets } from './snippetDefaults.js';

export const SNIPPETS_STORAGE_KEY = 'notepad-rebuild-snippets-v1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fields = ['name', 'prefix', 'content'];
const valid = entry => entry && typeof entry.id === 'string' && uuid.test(entry.id)
  && fields.every(key => typeof entry[key] === 'string');
const copy = entry => ({ id: entry.id, name: entry.name, prefix: entry.prefix, content: entry.content });
const immutable = list => Object.freeze(list.map(entry => Object.freeze(copy(entry))));

export function createSnippetStore(storage, { now = new Date(), idFactory = () => crypto.randomUUID() } = {}) {
  let initial;
  try {
    const raw = storage?.getItem(SNIPPETS_STORAGE_KEY);
    const parsed = raw === null || raw === undefined ? null : JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every(valid)) initial = parsed;
  } catch { /* Missing/corrupt records use main's defaults without writing. */ }
  let snapshot = Object.freeze({ snippets: immutable(initial ?? createDefaultSnippets({ now, idFactory })), storageWarning: false });
  const listeners = new Set();
  const publish = snippets => {
    const frozen = immutable(snippets);
    let storageWarning = false;
    try { storage.setItem(SNIPPETS_STORAGE_KEY, JSON.stringify(frozen)); }
    catch { storageWarning = true; }
    snapshot = Object.freeze({ snippets: frozen, storageWarning });
    listeners.forEach(listener => listener());
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    add: entry => {
      const created = { ...entry, id: entry?.id ?? idFactory() };
      if (!valid(created)) return null;
      publish([...snapshot.snippets, created]);
      return snapshot.snippets.at(-1);
    },
    update: entry => {
      if (!valid(entry)) return false;
      const index = snapshot.snippets.findIndex(snippet => snippet.id === entry.id);
      if (index < 0) return false;
      const next = [...snapshot.snippets];
      next[index] = entry;
      publish(next);
      return true;
    },
    remove: id => {
      if (!snapshot.snippets.some(snippet => snippet.id === id)) return false;
      publish(snapshot.snippets.filter(snippet => snippet.id !== id));
      return true;
    },
  };
}
