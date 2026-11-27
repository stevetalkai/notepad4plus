import { draftContents, usesDraftFile } from './draftContents.js';
import { documentText } from './formatOperations.js';
import { prepareFile, createDocumentEntry, installDocumentEntry, disposeDocumentEntry } from './documentEntry.js';
import { MAX_TABS } from './DocumentSession.js';

async function releaseUninstalledFiles(session, files) {
  await Promise.allSettled(files.filter((file) => file.path && !session.entries.has(file.id))
    .map((file) => session.platform.releaseDocument(file.id)));
}

async function prepareRestoredEntries(session, files) {
  const prepared = [];
  try {
    if (files.length > MAX_TABS) throw { code: 'tabLimit' };
    const ids = new Set();
    for (const file of files) {
      if (ids.has(file.id) || session.entries.has(file.id)) throw { code: 'documentChanged' };
      ids.add(file.id);
      prepared.push(createDocumentEntry(session, await prepareFile(session, file)));
    }
    return prepared;
  } catch (error) {
    prepared.forEach(disposeDocumentEntry);
    throw error;
  }
}

export function captureOpenTabs(session) {
  return {
    activeId: session.activeId,
    ...(session.captureRendererView ? { view: session.captureRendererView() } : {}),
    items: [...session.entries.values()].filter(({ metadata }) => !metadata.welcome).map((entry) => {
      const { metadata } = entry;
      const common = { id: metadata.id, name: metadata.name, pinned: metadata.pinned };
      if (metadata.dirty && (metadata.path || usesDraftFile(entry))) {
        return { ...common, kind: 'draft', version: metadata.version, contents: draftContents(session, entry) };
      }
      return metadata.path ? { ...common, kind: 'file' } : { ...common, kind: 'untitled',
        text: documentText(entry), savedText: entry.savedText,
        encoding: metadata.encoding, eol: metadata.eol };
    }),
  };
}

export async function restoreOpenTabs(session) {
  const initial = [...session.entries.values()];
  const revisions = initial.map(({ metadata }) => metadata.revision);
  let restoredFiles = [];
  try {
    const recovery = session.platform.takeRendererRecovery ? await session.platform.takeRendererRecovery() : null;
    session.rendererGeneration = recovery?.generation ?? 0;
    session.rendererViewState = recovery?.snapshot?.view ?? null;
    session.rendererWasReloaded = !!recovery?.snapshot;
    const result = recovery?.snapshot ?? await session.platform.restoreOpenTabs();
    restoredFiles = result.documents;
    session.rendererViewState = result.view ?? session.rendererViewState;
    // A late startup response must never replace edits or newly created tabs.
    if (session.disposed || session.entries.size !== initial.length || initial.some((entry, index) =>
      session.entries.get(entry.metadata.id) !== entry || entry.metadata.revision !== revisions[index])) {
      throw { code: 'documentChanged' };
    }
    if (result.documents.length) {
      const prepared = await prepareRestoredEntries(session, result.documents);
      if (session.disposed || session.entries.size !== initial.length || initial.some((entry,index) =>
        session.entries.get(entry.metadata.id) !== entry || entry.metadata.revision !== revisions[index])) {
        prepared.forEach(disposeDocumentEntry); throw { code: 'documentChanged' };
      }
      initial.forEach(({ metadata }) => session.remove(metadata.id));
      prepared.forEach((entry) => installDocumentEntry(session, entry));
      if (session.entries.has(result.activeId)) session.activeId = result.activeId;
    }
    session.restoreWarning = result.warning ?? null;
    session.recoveryReady = true;
  } catch (error) {
    await releaseUninstalledFiles(session, restoredFiles);
    session.restoreWarning = error?.detail ?? error?.message ?? error?.code ?? String(error);
    // Do not write an initial blank tab over a session that failed to load.
    session.recoveryReady = false;
  } finally {
    session.restoring = false;
    if (!session.disposed) session.publish();
  }
}

export async function prepareQuit(session, decideBatch, flush = async () => {}) {
  if (session.restoring) return false;
  for (const pending of session.saves.values()) await pending;
  const initial = [...session.entries.values()];
  const revisions = initial.map(entry => entry.metadata.revision);
  const dirty = initial.some(entry => entry.metadata.dirty);
  // Preserve a damaged old session on disk. If recovery is unavailable, keep
  // the explicit save/cancel choice so the user can still close safely.
  if (dirty && !session.recoveryReady) {
    const choice = await decideBatch(initial.filter(entry => entry.metadata.dirty).map(entry => ({ ...entry.metadata })));
    if (choice !== 'save' && choice !== 'discard') return false;
    if (choice === 'save') for (const entry of initial) {
      if (entry.metadata.dirty && (!(await session.save(entry.metadata.id)) || entry.metadata.dirty)) return false;
    }
  }
  await flush();
  if (session.persistenceWarning) throw { code: 'session', detail: session.persistenceWarning };
  return !session.disposed && session.entries.size === initial.length && initial.every((entry, i) =>
    session.entries.get(entry.metadata.id) === entry && entry.metadata.revision === revisions[i]);
}
