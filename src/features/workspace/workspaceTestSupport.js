import assert from 'node:assert/strict';
import { WorkspaceStore } from './WorkspaceStore.js';

export function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

export function root(id = 'workspace-a') {
  return { id, rootId: `${id}:root`, name: id, path: `/generated/${id}` };
}

export function node(id, isDirectory = false) {
  return { id, name: id, path: `/generated/${id}`, isDirectory };
}

export function harness() {
  const picks = [], trees = new Map(), calls = [], closed = [];
  const platform = {
    pickWorkspace: async () => {
      const value = await picks.shift();
      if (value instanceof Error || value?.code) throw value;
      if (value) platform.active = value.id;
      return value ?? null;
    },
    listWorkspaceDirectory: async (request) => {
      calls.push(request);
      const value = trees.get(request.directoryId) ?? [];
      if (typeof value === 'function') return value(request);
      if (value instanceof Error || value?.code) throw value;
      return page(request, value);
    },
    closeWorkspace: async (id) => { closed.push(id); if (platform.active === id) platform.active = null; },
    openDocuments: () => assert.fail('Directory browsing must not read document contents'),
    releaseDocument: () => assert.fail('Closing a workspace must not release an open document'),
  };
  const store = new WorkspaceStore({ platform });
  const pick = async (value = root()) => { picks.push(value); return store.pick(); };
  return { store, platform, picks, trees, calls, closed, pick };
}

export function page(request, entries) {
  const visible = entries.slice(0, request.visibleCount);
  return { directoryId: request.directoryId, entries: visible, visibleCount: visible.length,
    hasMore: visible.length < entries.length, total: entries.length };
}

export async function settle() { for (let index = 0; index < 5; index++) await Promise.resolve(); }
