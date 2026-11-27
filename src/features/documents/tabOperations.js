import { documentText } from './formatOperations.js';

export function togglePin(session, id) {
  const entry = session.entries.get(id);
  if (!entry) return;
  entry.metadata.pinned = !entry.metadata.pinned;
  session.publish();
}

export function moveDocument(session, id, destination) {
  const ids = [...session.entries.keys()];
  const source = ids.indexOf(id);
  if (source < 0) return;
  ids.splice(source, 1);
  ids.splice(Math.max(0, Math.min(ids.length, destination)), 0, id);
  session.entries = new Map(ids.map((key) => [key, session.entries.get(key)]));
  session.publish();
}

export function rememberClosed(session, entry) {
  const { metadata } = entry;
  session.closed.push({ ...metadata, text: metadata.path ? undefined : documentText(entry),
    savedText: metadata.path ? undefined : entry.savedText,
    preferredLanguage: metadata.path ? undefined : entry.buffer.preferredLanguage ?? null });
  if (session.closed.length > 10) session.closed.shift();
}

export async function reopenClosed(session) {
  const closed = session.closed.at(-1);
  if (!closed) return false;
  const file = closed.path ? await session.platform.reopenDocument(closed.id)
    : { ...closed, id: session.makeId(), welcome: false, pinned: false, restoreDirty: closed.dirty };
  const errors = await session.acceptFiles([file]);
  if (errors.length) throw errors[0];
  const index = session.closed.indexOf(closed);
  if (index >= 0) session.closed.splice(index, 1);
  session.publish();
  return true;
}

export async function closeTabs(session, { scope, anchorId }, decideBatch, flushBeforeRelease = async () => {}) {
  const entries = [...session.entries.values()];
  const anchor = entries.findIndex((entry) => entry.metadata.id === anchorId);
  if (anchor < 0 && scope !== 'all') return false;
  const ids = entries.filter(({ metadata }, index) => !metadata.pinned &&
    (scope === 'all' || (scope === 'others' && metadata.id !== anchorId) || (scope === 'right' && index > anchor)))
    .map(({ metadata }) => metadata.id);
  if (!ids.length) return true;
  for (const id of ids) if (session.saves.has(id)) await session.saves.get(id);
  const captured = new Map(ids.map((id) => {
    const entry = session.entries.get(id);
    return [id, { entry, revision: entry?.metadata.revision }];
  }));
  const dirty = ids.map((id) => session.entries.get(id)?.metadata).filter((document) => document?.dirty);
  const unchanged = () => !session.disposed && ids.every((id) => session.entries.get(id) === captured.get(id).entry
    && session.entries.get(id)?.metadata.revision === captured.get(id).revision
    && !session.entries.get(id)?.metadata.pinned);
  if (dirty.length) {
    const choice = await decideBatch(dirty.map((document) => ({ ...document })));
    if (!unchanged() || !['save', 'discard'].includes(choice)) return false;
    if (choice === 'save') {
      for (const document of dirty) {
        if (!unchanged() || !(await session.save(document.id)) || session.entries.get(document.id)?.metadata.dirty) return false;
      }
    }
  }
  if (!unchanged()) return false;
  await flushBeforeRelease();
  if (!unchanged()) return false;
  for (const id of ids) {
    if (!unchanged()) return false;
    await session.platform.releaseDocument(id, { remember: true });
    if (!unchanged()) return false;
  }
  ids.forEach((id) => session.remove(id, { remember: true }));
  if (!session.entries.size) session.newDocument({ welcome: true });
  return true;
}
