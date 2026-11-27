import { DocumentSession } from '../documents/DocumentSession.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { annotationModel } from '../annotations/annotationTestSupport.js';
import { MarkdownPreviewController } from './MarkdownPreviewController.js';

export const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
export const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
export const heading = (title = 'Title') => ({ id: 'md-heading-1-1', type: 'heading', startLine: 1, endLine: 1, depth: 1, title });

// The rendering algorithm has its own source tests. This small DOM surface
// exercises mounting/ownership of asynchronous stages rather than parsing HTML.
export function previewNode() {
  const events = new Map();
  const page = { activeElement: null, getSelection: () => null, addEventListener: (name, fn) => events.set(name, fn),
    removeEventListener: name => events.delete(name), createElement: () => element() };
  const element = () => {
    const classes = new Set();
    return { ownerDocument: page, dataset: {}, style: {}, children: [], clientWidth: 600, scrollTop: 0, isConnected: true,
      classList: { add: (...names) => names.forEach(name => classes.add(name)), remove: (...names) => names.forEach(name => classes.delete(name)) },
      append(node) { node.parentElement = this; this.children.push(node); },
      replaceChildren(...nodes) { this.children.forEach(node => { node.parentElement = null; }); this.children = [];
        nodes.forEach(node => this.append(node)); },
      remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(node => node !== this);
        this.parentElement = null; this.isConnected = false; },
      setAttribute(name, value) { this[name] = value; }, removeAttribute(name) { delete this[name]; },
      querySelectorAll: () => [], querySelector: () => null, getBoundingClientRect: () => ({ top: 0, left: 600, right: 1200, width: 600, height: 500 }),
      addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name),
      contains(node) { return node === this || this.children.some(child => child === node || child.contains(node)); },
      matches: selector => selector === '[data-markdown-preview]', closest: () => null,
      get innerText() { return this.children.map(node => node.innerHTML).join(''); } };
  };
  return element();
}

export function fixture(t, overrides = {}) {
  const calls = [], frames = new Map(), timers = new Map(), scroll = new Set();
  let sequence = 0, blocked = false;
  const resources = { prepare: async request => { calls.push(['prepare', request]); return { contextId: `context-${request.requestId}`, requestId: request.requestId,
    baseURL: null, imageURLs: {}, imageSources: [], warnings: [], authorizationNeeded: false, cancelled: false }; },
    authorize: async assets => ({ ...assets, cancelled: true }), release: async assets => calls.push(['release', assets]), ...overrides.resources };
  const platform = { writeClipboardText: async request => calls.push(['copy', request]),
    openMarkdownExternalURL: async request => calls.push(['url', request]), ...overrides.platform };
  const session = new DocumentSession({ createBuffer: file => annotationModel(file.text, file.id), platform });
  session.add({ id: 'primary', name: 'notes.md', text: '# Title\n- [ ] task\n', path: '/notes.md' });
  const split = new SplitEditors(session); split.connect();
  const primary = { buffer: session.getBuffer('primary'), position: { lineNumber: 2, column: 3 }, scrollTop: 100, zones: [],
    getModel() { return this.buffer; }, setModel(value) { this.buffer = value; }, getPosition() { return this.position; },
    setPosition(value) { this.position = value; calls.push(['position', value]); }, revealLineNearTop: line => calls.push(['reveal', line]),
    getRawOptions: () => ({ readOnly: false }), getDomNode: () => null,
    getScrollTop() { return this.scrollTop; }, getScrollLeft: () => 4,
    setScrollTop(value) { this.scrollTop = value; scroll.forEach(fn => fn()); },
    setScrollPosition(value) { this.scrollTop = value.scrollTop; calls.push(['scroll', value]); },
    getScrolledVisiblePosition: () => ({ top: 20, height: 18 }), getLayoutInfo: () => ({ height: 500 }),
    getTopForPosition() { return 36 + this.zones.length * 20; }, getTopForLineNumber: line => line * 18,
    getVisibleRanges: () => [{ startLineNumber: 1, endLineNumber: 3 }],
    onDidChangeModel: () => ({ dispose() {} }), onDidChangeCursorPosition: () => ({ dispose() {} }),
    onDidScrollChange(fn) { scroll.add(fn); return { dispose: () => scroll.delete(fn) }; },
    changeViewZones(fn) { fn({ addZone: zone => { const id = {}; this.zones.push({ id, ...zone }); return id; },
      removeZone: id => { this.zones = this.zones.filter(zone => zone.id !== id); } }); },
    deltaDecorations: () => [], pushUndoStop() { this.buffer.pushStackElement(); },
    executeEdits(source, edits) { calls.push(['edit', source]); this.buffer.pushEditOperations([], edits, () => null); }, focus: () => calls.push(['focus']) };
  split.onReady('primary', primary);
  const secondary = { buffer: null, getModel() { return this.buffer; }, setModel(value) { this.buffer = value; },
    focus: () => calls.push(['secondaryFocus']) };
  session.add({ id: 'secondary', name: 'other.md', text: '# Other', path: null }); session.activate('primary');
  secondary.buffer = session.getBuffer('secondary');
  split.open('secondary'); split.onReady('secondary', secondary); split.onFocus('secondary');
  const renderer = { processMarkdownPreview: async source => ({ html: source, blocks: [heading()], diagnostics: [], error: null }),
    renderMermaidDiagrams: async () => {}, ...overrides.renderer };
  const controller = new MarkdownPreviewController({ session, split: { controller: split }, platform, resources, onCopied: overrides.onCopied,
    enabled: true, getBlocked: () => blocked, loadRenderer: async () => renderer, makeRequestId: () => `request-${++sequence}`,
    frame: fn => { const id = {}; frames.set(id, fn); return id; }, cancelFrame: id => frames.delete(id),
    setTimer: fn => { const id = {}; timers.set(id, fn); return id; }, clearTimer: id => timers.delete(id),
    syncOptions: { ResizeObserver: null } });
  const preview = previewNode(); controller.connect(); controller.attachPreview(preview);
  t.after(() => { controller.dispose(); split.dispose(); session.dispose(); });
  return { controller, session, split, primary, secondary, renderer, resources, platform, preview, calls, frames, timers,
    setBlocked(value) { blocked = value; }, flushTimers() { const pending = [...timers.values()]; timers.clear(); pending.forEach(fn => fn()); } };
}
