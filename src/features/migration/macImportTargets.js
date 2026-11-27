// Adapters from the import to the live stores, so imported values take effect
// at once and the stores' own writes never overwrite them later.
import { MAX_TABS } from '../documents/DocumentSession.js';
import { setWatermarkNoticeHidden, watermarkNoticeHidden } from '../export/exportWatermark.js';

const replaceableWelcome = ({ metadata }) => metadata.welcome && !metadata.dirty && !metadata.path && !metadata.pinned;
const AI_FIELDS = ['baseUrl', 'model', 'translateTarget'];

// `latest()` returns the workspace values of the current render.
export function createMacImportTargets({ session, library, platform, latest }) {
  return {
    scripts: { state: () => library.importState(), replace: request => library.replaceForImport(request) },
    snippets: {
      list: () => latest().snippets.snippets,
      add: entry => !!latest().snippets.add(entry),
      remove: id => latest().snippets.remove(id),
    },
    appearance: { get: () => latest().appearance.appearance, set: patch => { latest().appearance.update(patch); } },
    focus: { get: () => latest().focus.preferences, set: patch => { latest().focus.update(patch); } },
    searchHistory: { get: () => latest().search.controller.getSnapshot().history, set: list => latest().search.controller.replaceHistory(list) },
    // History lists that extensions add: { id, sourceKey, limit, normalize, titleKey, icon, get, set }.
    lists: () => latest().extensionLists,
    list: id => latest().extensionLists.find(list => list.id === id),
    sqlPreview: { get: () => latest().sqlPreview.enabled, set: value => { latest().sqlPreview.setEnabled(value); } },
    watermark: { get: () => watermarkNoticeHidden(), set: value => setWatermarkNoticeHidden(value) },
    snapshots: {
      get: async () => {
        const preferences = await platform.getSnapshotPreferences();
        return preferences.warning ? null : preferences.retention;
      },
      set: async retention => { await platform.setSnapshotRetention(retention); },
    },
    ai: {
      get: async () => {
        const settings = await platform.getAiSettings();
        return Object.fromEntries(AI_FIELDS.map(field => [field, settings[field]]));
      },
      set: async patch => { await platform.saveAiSettings(patch); },
    },
    drafts: {
      state: () => {
        const entries = [...session.entries.values()];
        return { tabCapacity: MAX_TABS - entries.length + (entries.some(replaceableWelcome) ? 1 : 0),
          untitledTexts: entries.filter(entry => !entry.metadata.path).map(entry => entry.buffer.getValue()) };
      },
      // Each draft opens as a new unsaved tab; the current tabs are never replaced.
      open: async drafts => {
        const errors = await session.acceptFiles(drafts.map(draft => ({ id: session.makeId(), name: draft.title,
          text: draft.text, savedText: '', pinned: draft.isPinned })));
        return errors.length ? { ok: false, error: errors[0] } : true;
      },
    },
  };
}
