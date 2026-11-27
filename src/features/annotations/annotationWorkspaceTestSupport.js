import assert from 'node:assert/strict';
import { AnnotationStore } from './AnnotationStore.js';
import { DocumentSession } from '../documents/DocumentSession.js';
import { annotationModel } from './annotationTestSupport.js';

export const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
export async function settle() { for (let i = 0; i < 12; i++) await Promise.resolve(); }

export function annotationWorkspaceHarness({ root = { id: 'root-a', path: '/generated/a' }, seed = [] } = {}) {
  const listeners = new Set();
  const workspace = { root, capture() { return this.root; }, isCurrent(value) { return this.root === value; },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    set(value) { this.root = value; listeners.forEach((fn) => fn()); } };
  const records = new Map(seed.map((file) => [file.path, structuredClone(file)]));
  const calls = [];
  const revisions = new Map();
  const bindings = new Map();
  let sequence = records.size, session;
  const recordFor = (path) => {
    if (!records.has(path)) records.set(path, { recordId: `record-${++sequence}`, path, bookmarks: [], markers: [] });
    return records.get(path);
  };
  const platform = {
    calls, records, readWarning: [], writeWarning: [],
    async listRecent() { return []; },
    async readWorkspaceAnnotations(id) {
      calls.push({ type: 'read', id });
      assert.equal(id, workspace.root.id);
      return this.snapshot();
    },
    snapshot() {
      const current = workspace.root;
      const paths = new Set([...records.keys()].filter((path) => path.startsWith(`${current.path}/`)));
      for (const entry of session.entries.values()) if (entry.metadata.path?.startsWith(`${current.path}/`)) paths.add(entry.metadata.path);
      return { workspaceId: current.id, rootPath: current.path, revision: revisions.get(current.path) ?? 0,
        files: [...paths].map((path) => {
          const stored = recordFor(path), entry = [...session.entries.values()].find((entry) => entry.metadata.path === path);
          if (entry) bindings.set(stored.recordId, entry.metadata.id);
          return { ...structuredClone(stored), documentId: entry?.metadata.id ?? null, version: entry?.metadata.version ?? null,
            name: path.split('/').at(-1), relativePath: path.slice(current.path.length + 1) };
        }), warnings: structuredClone(this.readWarning) };
    },
    validate(request) {
      assert.equal(request.workspaceId, workspace.root.id);
      assert.equal(request.revision, revisions.get(workspace.root.path) ?? 0, 'native CAS request must use the latest accepted revision');
      assert.ok(session.entries.has(request.documentId), 'writer must run before document release');
      assert.equal(request.version, session.entries.get(request.documentId).metadata.version);
      const file = [...records.values()].find((file) => file.recordId === request.recordId);
      assert.ok(file, 'native record identity must be registered');
      assert.equal(bindings.get(request.recordId), request.documentId, 'the source must have been bound to this registered document');
      revisions.set(workspace.root.path, request.revision + 1);
      return file;
    },
    async writeDocumentAnnotations(request) {
      calls.push({ type: 'write', ...structuredClone(request) });
      const file = this.validate(request);
      assert.equal(file.path, session.entries.get(request.documentId).metadata.path);
      Object.assign(file, structuredClone({ bookmarks: request.bookmarks, markers: request.markers }));
      return { ...this.snapshot(), warnings: structuredClone(this.writeWarning) };
    },
    async moveDocumentAnnotations(request) {
      calls.push({ type: 'move', ...structuredClone(request) });
      const source = this.validate(request), path = session.entries.get(request.documentId).metadata.path;
      records.delete(source.path);
      bindings.delete(request.recordId);
      if (path.startsWith(`${workspace.root.path}/`)) Object.assign(recordFor(path), structuredClone({ bookmarks: request.bookmarks, markers: request.markers }));
      return { ...this.snapshot(), warnings: structuredClone(this.writeWarning) };
    },
    async clearWorkspaceBookmarks(request) {
      calls.push({ type: 'clear', ...request });
      assert.equal(request.workspaceId, workspace.root.id);
      assert.equal(request.revision, revisions.get(workspace.root.path) ?? 0);
      revisions.set(workspace.root.path, request.revision + 1);
      for (const file of records.values()) if (file.path.startsWith(`${workspace.root.path}/`)) file.bookmarks = [];
      return { ...this.snapshot(), warnings: structuredClone(this.writeWarning) };
    },
  };
  session = new DocumentSession({ createBuffer: (file) => annotationModel(file.text), platform });
  const store = new AnnotationStore();
  let disconnect = null;
  return { workspace, platform, session, store, records, calls,
    add(id, path, text = 'one\ntwo\nthree\nfour') {
      return session.add({ id, path, text, name: path?.split('/').at(-1) ?? 'Untitled-1', version: `version-${id}` });
    },
    connect() { disconnect?.(); disconnect = store.connect(session, { workspace, platform }); },
    dispose() { disconnect?.(); store.dispose(); session.dispose(); },
  };
}
