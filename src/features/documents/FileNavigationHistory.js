// main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0:
// Sources/Core/Navigation/FileNavigationHistory.swift. Session-only document IDs.
export const FILE_NAVIGATION_CAPACITY = 50;

export class FileNavigationHistory {
  constructor(capacity = FILE_NAVIGATION_CAPACITY) {
    this.capacity = Number.isSafeInteger(capacity) ? Math.max(1, capacity) : FILE_NAVIGATION_CAPACITY;
    this.entries = [];
    this.cursor = 0;
  }

  get currentId() { return this.entries[this.cursor] ?? null; }
  get canGoBack() { return this.entries.length > 0 && this.cursor > 0; }
  get canGoForward() { return this.entries.length > 0 && this.cursor < this.entries.length - 1; }

  recordVisit(id) {
    if (this.currentId === id) return;
    this.entries = this.entries.slice(0, this.cursor + 1);
    this.entries.push(id);
    this.cursor = this.entries.length - 1;
    const overflow = this.entries.length - this.capacity;
    if (overflow > 0) {
      this.entries.splice(0, overflow);
      this.cursor = Math.max(0, this.cursor - overflow);
    }
  }

  goBack() {
    if (!this.canGoBack) return null;
    this.cursor -= 1;
    return this.currentId;
  }

  goForward() {
    if (!this.canGoForward) return null;
    this.cursor += 1;
    return this.currentId;
  }

  retain(openIds) {
    const filtered = [];
    let mappedCursor = 0;
    this.entries.forEach((id, index) => {
      if (openIds.has(id) && filtered.at(-1) !== id) filtered.push(id);
      if (index <= this.cursor) mappedCursor = Math.max(0, filtered.length - 1);
    });
    this.entries = filtered;
    this.cursor = filtered.length ? Math.min(mappedCursor, filtered.length - 1) : 0;
  }

  clear() { this.entries = []; this.cursor = 0; }
}
