import { WorkspaceStore } from '../workspace/WorkspaceStore.js';
import { deferred, root } from '../workspace/workspaceTestSupport.js';
import { FolderSearchStore } from './FolderSearchStore.js';

export { deferred };
export async function settle() { for (let index = 0; index < 8; index++) await Promise.resolve(); }

export function searchUpdate(info, request, { rows = 1, finished = false, scanned = rows, skipped = [], skipCount = skipped.length } = {}) {
  const matches = Array.from({ length: rows }, (_, index) => ({ id: `${info.searchId}:match-${index}`,
    lineNumber: index + 1, lineText: `  ${request.query} generated preview  `, matchCount: index === 0 ? 2 : 1,
    startColumn: 3, endColumn: 3 + request.query.length }));
  return { searchId: info.searchId, workspaceId: info.workspaceId, scannedFiles: scanned, finished,
    result: { query: request.query, mode: request.mode, matchCase: request.matchCase,
      totalMatches: rows ? rows + 1 : 0, fileCount: rows ? 1 : 0, skippedFileCount: skipCount, skippedFiles: skipped,
      isTruncated: !finished, elapsedSeconds: 0.25, error: null },
    fileGroups: rows ? [{ id: `${info.searchId}:file`, fileName: 'generated.txt', path: '/generated/generated.txt',
      relativePath: 'generated.txt', matches }] : [] };
}

export function harness() {
  const calls = [], cancelled = [], opened = [], starts = [], pages = [];
  let progress = null, releases = 0, number = 0;
  const requests = new Map(), infos = new Map();
  const platform = {
    startWorkspaceSearch: async request => {
      calls.push({ kind: 'start', request });
      const response = starts.shift();
      if (response) return typeof response === 'function' ? response(request) : response;
      const info = { searchId: `search-${++number}`, workspaceId: request.workspaceId,
        scope: { directoryId: request.directoryId, name: 'generated scope', path: '/generated/scope' } };
      requests.set(info.searchId, request); infos.set(info.searchId, info); return info;
    },
    readWorkspaceSearchPage: async request => {
      calls.push({ kind: 'page', request });
      const response = pages.shift();
      return response ? typeof response === 'function' ? response(request) : response
        : searchUpdate(infos.get(request.searchId), requests.get(request.searchId));
    },
    cancelWorkspaceSearch: async request => { cancelled.push(request); return true; },
    onWorkspaceSearchProgress: async callback => { progress = callback; return () => { releases++; progress = null; }; },
  };
  const workspace = new WorkspaceStore({ platform });
  workspace.replaceRoot(root());
  workspace.indexState.index = { ...workspace.indexState.index, extensions: ['js', 'txt', 'swift'] };
  workspace.directories[workspace.root.rootId] = { ...workspace.directories[workspace.root.rootId], loaded: true,
    entries: [{ id: 'folder-id', name: 'nested', path: '/generated/workspace-a/nested', isDirectory: true }] };
  workspace.reconcile(); workspace.publish();
  const sessionListeners = new Set();
  const documentSession = { disposed: false, restoring: false, platform,
    subscribe: listener => { sessionListeners.add(listener); return () => sessionListeners.delete(listener); } };
  const store = new FolderSearchStore({ workspaceStore: workspace, documentSession, platform,
    openResult: async request => { opened.push(request); return { id: 'document' }; } });
  store.connect();
  return { store, workspace, documentSession, platform, calls, cancelled, opened, starts, pages,
    emit: update => progress?.({ workspaceId: update.workspaceId, searchId: update.searchId, update }),
    releaseCount: () => releases, publishSession: () => sessionListeners.forEach(listener => listener()) };
}
