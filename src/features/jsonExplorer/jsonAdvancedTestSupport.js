import { JSONExplorerController } from './JSONExplorerController.js';
import { parseJSONDocument } from './core/document.js';
import { searchJSONNodes } from './core/search.js';
import { inspectRelatedValues } from './core/relatedValues.js';

export async function advancedExplorer({ text = '{"items":[{"value":1},{"value":null},{},{"value":"missing"}]}' } = {}) {
  const buffer = { text, revision: 1, requestedLanguage: 'json',
    getValue() { return this.text; }, getValueLength() { return this.text.length; }, getLineCount: () => 1,
    getAlternativeVersionId() { return this.revision; }, isDisposed: () => false,
    getPositionAt: offset => ({ lineNumber: 1, column: offset + 1 }), getOffsetAt: position => position.column - 1 };
  const entry = { buffer, metadata: { name: 'data.json' } }, events = new Set(), writes = [];
  const primary = { getModel: () => buffer, getPosition: () => ({ lineNumber: 1, column: 1 }),
    setSelection() {}, revealRangeInCenterIfOutsideViewport() {}, focus() {} };
  const session = { activeId: 'a', entries: new Map([['a', entry]]), subscribe: callback => { events.add(callback); return () => events.delete(callback); } };
  const split = { primaryEditor: { current: primary }, subscribe: () => () => {} }, counters = { searches: 0, related: 0 };
  const platform = { writeClipboardText: async request => { writes.push(request); } };
  const controller = new JSONExplorerController({ session, split, platform, enabled: true,
    parse: parseJSONDocument, setTimer: () => 0, clearTimer() {},
    searchNodes(...args) { counters.searches++; return searchJSONNodes(...args); },
    inspectRelated(...args) { counters.related++; return inspectRelatedValues(...args); } });
  controller.connect(); await controller.refresh();
  return { controller, session, buffer, entry, primary, platform, writes, counters,
    node: path => controller.snapshot.document.nodesByPath.get(JSON.stringify(path)),
    emit: () => events.forEach(callback => callback()) };
}

export async function settleJSONRequests() { for (let index = 0; index < 4; index++) await Promise.resolve(); }
