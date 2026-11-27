import assert from 'node:assert/strict';
import { harness, page } from './workspaceTestSupport.js';
import { DocumentSession } from '../documents/DocumentSession.js';
import { normalizedModel } from '../documents/undoableModelTestSupport.js';
import { WorkspaceTrashOperations } from './WorkspaceTrashOperations.js';

// Native registration is explicit. Matching display paths never establish
// membership, and releases really remove records so rollback/save is exercised.
export async function trashHarness(t, { count = 1, nested = false } = {}) {
  const h = harness(), events = [], calls = [], records = new Map(), related = new Set(), tokens = new Map(), closed = [];
  const entry = { id: 'folder', name: 'folder', path: '/generated/workspace-a/folder', isDirectory: true };
  const parent = { id: 'parent', name: 'parent', path: '/generated/workspace-a/parent', isDirectory: true };
  h.trees.set('workspace-a:root', nested ? [parent] : [entry]);
  h.trees.set('parent', [entry]); h.trees.set('folder', []); await h.pick();
  if (nested) await h.store.toggleDirectory('parent');
  await h.store.toggleDirectory('folder');
  let session, sequence = 0, draft = 0;
  const platform = h.platform;
  platform.listRecent = async () => [];
  platform.prepareWorkspaceTrash = async request => {
    calls.push({ type: 'prepare', ...request });
    const operationId = `operation-${++sequence}`;
    const documents = [...records].filter(([id]) => related.has(id)).map(([id, record]) => ({ id, ...record }));
    tokens.set(operationId, new Map(documents.map(document => [document.id, { ...document }])));
    return { ...request, operationId, entry, documents, affectedDocumentIds: documents.map(document => document.id) };
  };
  platform.releaseDocument = async (id, options) => {
    calls.push({ type: 'release', id, ...options }); records.delete(id);
    if (options.remember) { closed.push(id); if (closed.length > 10) closed.shift(); }
  };
  platform.cancelWorkspaceTrash = async request => {
    calls.push({ type: 'cancel', ...request });
    const backup = tokens.get(request.operationId);
    for (const id of request.restoreDocumentIds ?? []) {
      assert.ok(backup?.has(id), 'rollback must only restore an originally authorized document');
      if (!records.has(id)) records.set(id, { ...backup.get(id) });
      const index = closed.indexOf(id); if (index >= 0) closed.splice(index, 1);
    }
    tokens.delete(request.operationId);
  };
  platform.trashWorkspaceNode = async request => {
    calls.push({ type: 'trash', ...request });
    if ([...records.keys()].some(id => related.has(id))) throw { code: 'workspaceTrashOpenDocuments' };
    h.trees.set('workspace-a:root', []);
    const affectedDocumentIds = [...tokens.get(request.operationId).keys()];
    tokens.delete(request.operationId);
    return { workspaceId: request.workspaceId, nodeId: request.nodeId, entry,
      affectedDocumentIds, trashed: true, confirmed: true, warning: null };
  };
  platform.saveDocument = async request => {
    calls.push({ type: 'save', ...request }); const record = records.get(request.id);
    if (!record) throw { code: 'notFound' };
    if (record.path_uncertain && !request.saveAs) throw { code: 'workspaceRenameIncomplete' };
    if (!request.saveAs && request.version !== record.version) throw { code: 'externalChange' };
    Object.assign(record, { name: request.name, version: `${record.version}:saved`, savedText: request.text,
      path: request.saveAs ? `/generated/safe-${request.id}.txt` : record.path, path_uncertain: false });
    return { id: request.id, ...record };
  };
  session = new DocumentSession({ createBuffer: file => normalizedModel(file.text), platform, makeId: () => `draft-${++draft}` });
  const add = (id, isRelated = true, options = {}) => {
    const path = options.path ?? `/generated/workspace-a/${isRelated ? 'folder' : 'elsewhere'}/${id}.txt`;
    const file = { id, path, name: `${id}.txt`, text: 'original\n', version: `version-${id}`, ...options };
    related[isRelated ? 'add' : 'delete'](id);
    records.set(id, { path, name: file.name, version: file.version, encoding: 'utf-8', bom: false, savedText: file.text });
    session.add(file); return session.entries.get(id);
  };
  for (let index = 0; index < count; index++) add(`doc-${index}`);
  const controller = new WorkspaceTrashOperations({ workspace: h.store, session, onEvent: event => events.push(event) });
  t.after(() => { controller.dispose(); session.dispose(); h.store.dispose(); });
  return { ...h, treeCalls: h.calls, session, controller, entry, events, calls, records, related, tokens, nativeClosed: closed, add };
}
