import { lineMarkerStyle } from './lineMarkerStyles.js';

// Same workspace JSON shapes as main de52d696; native storage is supplied by the caller.
// No storage means session-only records. Draft identities are never serialized.
export const BOOKMARK_STORAGE_KEY = 'workspace_bookmarks.json';
export const LINE_MARKER_STORAGE_KEY = 'workspace_line_markers.json';

export function normalizeBookmarks(records = []) {
  const lines = new Map();
  for (const record of records) {
    const line = typeof record === 'number' ? record : record?.line;
    if (Number.isInteger(line) && line >= 1) lines.set(line, {
      line, previewText: typeof record?.previewText === 'string' ? record.previewText.trim() : '',
    });
  }
  return [...lines.values()].sort((a, b) => a.line - b.line);
}

export function normalizeMarkers(records = []) {
  const lines = new Map();
  for (const record of records) {
    const line = typeof record === 'number' ? record : record?.line;
    if (Number.isInteger(line) && line >= 1) lines.set(line, { line,
      styleId: lineMarkerStyle(record?.styleId ?? record?.styleID).id,
      previewText: typeof record?.previewText === 'string' ? record.previewText.trim() : '',
    });
  }
  return [...lines.values()].sort((a, b) => a.line - b.line);
}

const emptyState = () => ({ workspaceBookmarks: {}, workspaceMarkers: {} });
const object = (value) => value && typeof value === 'object' && !Array.isArray(value);

export class AnnotationPersistence {
  constructor({ storage } = {}) {
    this.storage = storage;
    this.state = emptyState();
    this.sessionFiles = new Map();
    this.warning = null;
    if (!storage) return;
    for (const [key, field, normalize] of [
      [BOOKMARK_STORAGE_KEY, 'workspaceBookmarks', normalizeBookmarks],
      [LINE_MARKER_STORAGE_KEY, 'workspaceMarkers', normalizeMarkers],
    ]) {
      try {
        const value = JSON.parse(storage.getItem(key) ?? '{}')?.[field];
        if (!object(value)) continue;
        for (const [root, files] of Object.entries(value)) {
          if (!object(files)) continue;
          const storedFiles = {};
          for (const [path, records] of Object.entries(files)) {
            if (Array.isArray(records)) storedFiles[path] = normalize(records);
          }
          this.state[field][root] = storedFiles;
        }
      } catch (error) { this.warning = error; }
    }
  }

  get({ path, workspaceRoot }) {
    if (!path) return { bookmarks: [], markers: [] };
    if (!workspaceRoot) return this.sessionFiles.get(path) ?? { bookmarks: [], markers: [] };
    return {
      bookmarks: normalizeBookmarks(this.state.workspaceBookmarks[workspaceRoot]?.[path] ?? []),
      markers: normalizeMarkers(this.state.workspaceMarkers[workspaceRoot]?.[path] ?? []),
    };
  }

  set(identity, { bookmarks, markers }) {
    const { path, workspaceRoot } = identity;
    if (!path) return;
    const records = { bookmarks: normalizeBookmarks(bookmarks), markers: normalizeMarkers(markers) };
    if (!workspaceRoot) {
      if (records.bookmarks.length || records.markers.length) this.sessionFiles.set(path, records);
      else this.sessionFiles.delete(path);
      return;
    }
    for (const [field, values] of [['workspaceBookmarks', records.bookmarks], ['workspaceMarkers', records.markers]]) {
      const files = this.state[field][workspaceRoot] ?? {};
      if (values.length) files[path] = values;
      else delete files[path];
      if (Object.keys(files).length) this.state[field][workspaceRoot] = files;
      else delete this.state[field][workspaceRoot];
    }
    this.save();
  }

  move(source, destination, records = this.get(source)) {
    if (source.path === destination.path && source.workspaceRoot === destination.workspaceRoot) return;
    if (source.path === destination.path) { this.rebind(source, destination, records); return; }
    this.set(source, { bookmarks: [], markers: [] });
    this.set(destination, records);
  }

  rebind(source, destination, records = this.get(source)) {
    // Closing or switching a workspace preserves the original root's records.
    if (source.path === destination.path && source.workspaceRoot === destination.workspaceRoot) return;
    this.set(source, records);
    this.set(destination, records);
  }

  replaceWorkspace(root, files) {
    const bookmarks = {}, markers = {};
    for (const file of files) {
      const lines = normalizeBookmarks(file.bookmarks), colours = normalizeMarkers(file.markers);
      if (lines.length) bookmarks[file.path] = lines;
      if (colours.length) markers[file.path] = colours;
    }
    if (Object.keys(bookmarks).length) this.state.workspaceBookmarks[root] = bookmarks;
    else delete this.state.workspaceBookmarks[root];
    if (Object.keys(markers).length) this.state.workspaceMarkers[root] = markers;
    else delete this.state.workspaceMarkers[root];
  }

  clearWorkspaceBookmarks(root) {
    delete this.state.workspaceBookmarks[root];
    this.save();
  }

  exportWorkspaceState() {
    const bookmarks = JSON.parse(JSON.stringify({ workspaceBookmarks: this.state.workspaceBookmarks }));
    const workspaceMarkers = {};
    for (const [root, files] of Object.entries(this.state.workspaceMarkers)) {
      workspaceMarkers[root] = {};
      for (const [path, records] of Object.entries(files)) workspaceMarkers[root][path] = records.map(
        ({ line, styleId, previewText }) => ({ line, styleID: styleId, previewText }));
    }
    return { bookmarks, markers: { workspaceMarkers } };
  }

  save() {
    if (!this.storage) return;
    try {
      const value = this.exportWorkspaceState();
      this.storage.setItem(BOOKMARK_STORAGE_KEY, JSON.stringify(value.bookmarks));
      this.storage.setItem(LINE_MARKER_STORAGE_KEY, JSON.stringify(value.markers));
      this.warning = null;
    } catch (error) { this.warning = error; }
  }
}
