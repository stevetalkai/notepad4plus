import { normalizeBookmarks, normalizeMarkers } from './annotationPersistence.js';
import { lineMarkerStyle } from './lineMarkerStyles.js';

const point = (line) => ({ startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 });
const version = (model) => model.getAlternativeVersionId?.() ?? model.getVersionId?.();

// One controller per document model; owner 0 decorations are visible in both panes.
export function createDocumentAnnotations({ documentId, model, initial = {}, onChange, labels = {} }) {
  const anchors = new Map();
  const versions = new Map();
  let sequence = 0, disposed = false, snapshot, scopeChanges = null;
  const lineInModel = (line) => Math.max(1, Math.min(line, model.getLineCount()));
  const lineOf = (anchor) => model.getDecorationRange(anchor.decorationId)?.startLineNumber ?? anchor.line;
  const options = (anchor, markerLines) => {
    const marker = anchor.type === 'marker', style = lineMarkerStyle(anchor.styleId);
    const hover = marker ? labels.marker?.(style.id, anchor.line) : labels.bookmark?.(anchor.line);
    return { description: `document-${anchor.type}`, isWholeLine: false,
      glyphMarginClassName: marker ? `annotation-line-marker annotation-marker-${style.id}`
        : markerLines.has(anchor.line) ? undefined : 'annotation-bookmark',
      glyphMarginHoverMessage: hover ? { value: hover } : undefined,
      stickiness: marker ? 1 : 0,
      overviewRuler: { color: marker ? style.hex : '#4a9eff', position: 1 },
      minimap: { color: marker ? style.hex : '#4a9eff', position: 1 },
    };
  };
  const updateOptions = () => {
    const markerLines = new Set([...anchors.values()].filter((a) => a.type === 'marker').map(lineOf));
    model.changeDecorations((accessor) => {
      for (const anchor of anchors.values()) accessor.changeDecorationOptions(anchor.decorationId, options(anchor, markerLines));
    });
  };
  const remember = () => {
    // A session subscriber can refresh before our content listener receives undo.
    // Never overwrite an already visited version with the collapsed delete position.
    const positions = versions.get(version(model)) ?? new Map();
    for (const [id, anchor] of anchors) if (!positions.has(id)) positions.set(id, lineOf(anchor));
    versions.set(version(model), positions);
  };
  const collect = () => {
    const bookmarks = [], markers = [];
    for (const anchor of anchors.values()) {
      anchor.line = lineInModel(lineOf(anchor));
      const record = { line: anchor.line, previewText: model.getLineContent(anchor.line).trim() };
      if (anchor.type === 'bookmark') bookmarks.push(record);
      else markers.push({ ...record, styleId: anchor.styleId });
    }
    const next = { documentId, bookmarks: normalizeBookmarks(bookmarks), markers: normalizeMarkers(markers) };
    const changed = JSON.stringify(next) !== JSON.stringify(snapshot);
    snapshot = next;
    updateOptions();
    remember();
    if (changed) onChange?.(snapshot);
    return snapshot;
  };
  const add = (type, record) => {
    const anchor = { ...record, line: lineInModel(record.line), type };
    anchor.decorationId = model.deltaDecorations([], [{ range: point(anchor.line), options: options(anchor, new Set()) }], 0)[0];
    anchors.set(++sequence, anchor);
  };
  const removeAt = (type, line) => {
    const ids = [];
    for (const [id, anchor] of anchors) if (anchor.type === type && lineOf(anchor) === line) {
      ids.push(anchor.decorationId); anchors.delete(id);
    }
    if (ids.length) model.deltaDecorations(ids, []);
    return !!ids.length;
  };
  const rememberScopeOperation = (type, line) => {
    if (!scopeChanges) return;
    scopeChanges[type === 'bookmark' ? 'bookmarks' : 'markers'].set(line,
      [...anchors].filter(([, anchor]) => anchor.type === type && lineOf(anchor) === line).map(([id]) => id));
  };
  for (const record of normalizeBookmarks(initial.bookmarks)) add('bookmark', record);
  for (const record of normalizeMarkers(initial.markers)) add('marker', record);
  collect();
  const content = model.onDidChangeContent((event = {}) => {
    if (disposed) return;
    if (event.isFlush) {
      // setValue removes decorations and undo history; retain marks at valid current lines.
      versions.clear();
      for (const anchor of anchors.values()) {
        anchor.line = lineInModel(anchor.line);
        anchor.decorationId = model.deltaDecorations([], [{ range: point(anchor.line), options: options(anchor, new Set()) }], 0)[0];
      }
    } else if (event.isUndoing || event.isRedoing) {
      const previous = versions.get(version(model));
      if (previous) model.changeDecorations((accessor) => {
        for (const [id, anchor] of anchors) if (previous.has(id)) {
          accessor.changeDecoration(anchor.decorationId, point(lineInModel(previous.get(id))));
        }
      });
    }
    collect();
  });
  return {
    model, getSnapshot: () => snapshot,
    beginWorkspaceChange() { scopeChanges = { bookmarks: new Map(), markers: new Map(), clearBookmarks: false }; },
    cancelWorkspaceChange() { scopeChanges = null; },
    restoreWorkspaceRecords(initial) {
      const changes = scopeChanges ?? { bookmarks: new Map(), markers: new Map(), clearBookmarks: false };
      const keep = new Set([...changes.bookmarks.values(), ...changes.markers.values()].flat());
      const removed = [];
      for (const [id, anchor] of anchors) if (!keep.has(id)) { removed.push(anchor.decorationId); anchors.delete(id); }
      if (removed.length) model.deltaDecorations(removed, []);
      for (const [field, type, normalize] of [['bookmarks', 'bookmark', normalizeBookmarks], ['markers', 'marker', normalizeMarkers]]) {
        if (field === 'bookmarks' && changes.clearBookmarks) continue;
        const occupied = new Set([...anchors.values()].filter((anchor) => anchor.type === type).map(lineOf));
        for (const value of normalize(initial[field])) {
          const line = lineInModel(value.line);
          if (changes[field].has(line) || occupied.has(line)) continue;
          add(type, { ...value, line }); occupied.add(line);
        }
      }
      scopeChanges = null;
      collect();
    },
    synchronize: collect,
    setLabels(next) { labels = next; updateOptions(); },
    toggleBookmark(line) {
      if (!Number.isInteger(line) || line < 1 || line > model.getLineCount()) return false;
      if (!removeAt('bookmark', line)) add('bookmark', { line });
      rememberScopeOperation('bookmark', line);
      collect(); return true;
    },
    setMarker(line, styleId) {
      if (!Number.isInteger(line) || line < 1 || line > model.getLineCount()) return false;
      const existing = [...anchors].filter(([, anchor]) => anchor.type === 'marker' && lineOf(anchor) === line);
      const retained = existing.at(-1);
      if (retained) {
        // Recolouring changes the existing mark, retaining its positions in text undo history.
        retained[1].styleId = lineMarkerStyle(styleId).id;
        const removed = existing.slice(0, -1);
        for (const [id] of removed) anchors.delete(id);
        if (removed.length) model.deltaDecorations(removed.map(([, anchor]) => anchor.decorationId), []);
      } else add('marker', { line, styleId: lineMarkerStyle(styleId).id });
      rememberScopeOperation('marker', line);
      collect(); return true;
    },
    removeMarker(line) { const changed = removeAt('marker', line); rememberScopeOperation('marker', line); if (changed) collect(); return changed; },
    clearBookmarks() {
      if (scopeChanges) { scopeChanges.clearBookmarks = true; scopeChanges.bookmarks.clear(); }
      const ids = [];
      for (const [id, anchor] of anchors) if (anchor.type === 'bookmark') {
        ids.push(anchor.decorationId); anchors.delete(id);
      }
      if (ids.length) { model.deltaDecorations(ids, []); collect(); }
    },
    dispose() {
      if (disposed) return;
      disposed = true; content.dispose();
      if (!model.isDisposed?.()) model.deltaDecorations([...anchors.values()].map((a) => a.decorationId), []);
      anchors.clear(); versions.clear();
    },
  };
}
