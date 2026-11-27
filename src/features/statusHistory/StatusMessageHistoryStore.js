export const STATUS_HISTORY_LIMIT = 100;
export class StatusMessageHistoryStore {
  constructor({ now = Date.now, limit = STATUS_HISTORY_LIMIT } = {}) {
    this.now = now; this.limit = limit; this.sequence = 0; this.listeners = new Set();
    this.snapshot = { entries: [], lastMessage: null };
  }
  getSnapshot = () => this.snapshot;
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  publish(value) { this.snapshot = value; this.listeners.forEach(listener => listener()); }
  record = text => {
    if (typeof text !== 'string' || !text.trim() || text === this.snapshot.entries[0]?.text) return false;
    const item = { id: ++this.sequence, text, time: this.now() };
    this.publish({ lastMessage: text, entries: [item, ...this.snapshot.entries].slice(0, this.limit) });
    return true;
  };
  clear = () => this.publish({ ...this.snapshot, entries: [] });
}
