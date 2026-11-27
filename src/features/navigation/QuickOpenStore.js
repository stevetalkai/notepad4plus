import { buildQuickOpenItems } from './quickOpenItems.js';

// This store owns only list metadata. Disposing it never cancels a selected
// recent-file request, which continues independently of the dismissed dialog.
export class QuickOpenStore {
  constructor(session) {
    this.session = session;
    this.query = '';
    this.listeners = new Set();
    this.disposed = false;
    this.snapshot = this.read();
    this.releaseSession = session.subscribe(() => this.update());
  }

  read() {
    return { query: this.query,
      items: buildQuickOpenItems({ documents: this.session.getSnapshot().documents,
        recent: this.session.recent, query: this.query }),
      recentWarning: this.session.recentWarning ?? null };
  }

  getSnapshot = () => this.snapshot;
  subscribe = (listener) => {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  update() {
    if (this.disposed) return;
    this.snapshot = this.read();
    this.listeners.forEach((listener) => listener());
  }

  setQuery(query) {
    if (typeof query !== 'string') throw new TypeError('query must be a string');
    if (this.disposed || query === this.query) return;
    this.query = query;
    this.update();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseSession();
    this.listeners.clear();
  }
}
