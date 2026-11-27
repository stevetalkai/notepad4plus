import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { FolderSearchStore } from '../folderSearch/FolderSearchStore.js';
import { WorkspaceStore } from '../workspace/WorkspaceStore.js';
import { deferred, root, settle } from '../workspace/workspaceTestSupport.js';
import { FolderReplaceStore } from './FolderReplaceStore.js';

export { deferred, root, settle };
export function previewUpdate(info, { counts = [3], scanned = counts.length, finished = true,
  cancelled = false, skipped = [], skippedCount = skipped.length, error = null } = {}) {
  const files = counts.map((matchCount, index) => ({ id: `${info.previewId}:file-${index}`,
    fileName: `file-${index}.txt`, path: `${info.scope.path}/file-${index}.txt`, relativePath: `file-${index}.txt`,
    matchCount, changed: true }));
  return { workspaceId: info.workspaceId, previewId: info.previewId, scannedFiles: scanned, finished, cancelled,
    totalMatches: counts.reduce((sum, count) => sum + count, 0), fileCount: files.length, files,
    skippedFileCount: skippedCount, skippedFiles: skipped, error };
}

export function harness() {
  const documents = setup(), calls = [], cancelled = [], starts = [], pages = [], validations = [], infos = new Map();
  let sequence = 0;
  const platform = { ...documents.platform,
    startWorkspaceSearch: () => assert.fail('Preview must not start or cancel directory search'),
    cancelWorkspaceSearch: () => assert.fail('Preview must not cancel directory search'),
    startWorkspaceReplacePreview: async request => {
      calls.push({ kind: 'start', request });
      const response = starts.shift();
      if (response) return typeof response === 'function' ? response(request) : response;
      const search = request.search;
      const info = { workspaceId: search.workspaceId, previewId: `preview-${++sequence}`,
        scope: { directoryId: search.directoryId, name: 'workspace-a', path: '/generated/workspace-a' },
        query: search.query, replacement: request.replacement,
        matchCase: search.matchCase, wholeWord: search.wholeWord, isRegex: search.isRegex };
      infos.set(info.previewId, info); return info;
    },
    readWorkspaceReplacePreview: async request => {
      calls.push({ kind: 'page', request });
      const response = pages.shift();
      return response ? typeof response === 'function' ? response(request, infos.get(request.previewId)) : response
        : previewUpdate(infos.get(request.previewId));
    },
    cancelWorkspaceReplacePreview: async request => { cancelled.push(request); return true; },
    validateWorkspaceReplacePreview: async request => {
      calls.push({ kind: 'validate', request });
      const response = validations.shift();
      if (response) return typeof response === 'function' ? response(request) : response;
      const update = store.getSnapshot().update;
      return { ...request, totalMatches: update.totalMatches, fileCount: update.fileCount, verifiedFiles: update.fileCount };
    },
  };
  const workspace = new WorkspaceStore({ platform }); workspace.replaceRoot(root());
  const search = new FolderSearchStore({ workspaceStore: workspace, documentSession: documents.session, platform });
  search.connect(); search.setExpanded(true); search.setQuery('needle');
  const store = new FolderReplaceStore({ folderSearch: { store: search, ...search.getSnapshot() },
    documentSession: documents.session, platform }); store.connect();
  return { store, search, workspace, session: documents.session, documents, platform, calls, cancelled, starts, pages, validations, infos };
}

export function addMatchedDocument(h, index = 0, dirty = false) {
  const id = `matching-${index}`;
  h.session.add({ id, name: `file-${index}.txt`, path: `/generated/workspace-a/file-${index}.txt`, text: 'original saved text' });
  if (dirty) h.session.getBuffer(id).setValue('unsaved text');
  return id;
}
