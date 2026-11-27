// Shared fixtures for the macOS import tests.
import { DEFAULT_SCRIPT_ID, SCRIPT_PLUGINS } from '../scripts/scriptCatalog.js';

export const DEFAULT_DRAFT = SCRIPT_PLUGINS.find(plugin => plugin.id === DEFAULT_SCRIPT_ID).source;
const plugin = (id, fields = {}) => ({ id, name: id, summary: '', source: '', kind: 'user', category: 'general', isEnabled: true,
  updatedAt: 1, isPinned: false, pinnedAt: null, shortcutSlot: null, ...fields });
export const mac = (id, fields = {}) => ({ id, name: id, summary: '', source: '', kind: 'user', category: 'general', isEnabled: true,
  updatedAt: 700000000, wasPinned: false, ...fields });

export function libraryFixture() {
  return { version: 'v1', writable: true, selectedId: DEFAULT_SCRIPT_ID, plugins: [
    plugin(DEFAULT_SCRIPT_ID, { name: 'Script Draft', source: DEFAULT_DRAFT }),
    plugin('builtin.trim-trailing-whitespace', { kind: 'builtIn', isPinned: true, pinnedAt: 3, shortcutSlot: 1 }),
    plugin('user.script.keep', { name: 'Keep', source: 'k' }),
    plugin('user.script.same', { name: 'Same', summary: 's', source: 'x' }),
  ] };
}

export function macScripts() {
  return { skipped: 2, unknownCategories: 1, entries: [
    mac('user.script.same', { name: 'Same', summary: 's', source: 'x' }),
    mac('user.script.keep', { name: 'Keep', source: 'k2', category: 'lineOps', updatedAt: 712.5 }),
    mac('user.script.new', { name: 'Same', source: 'y', isEnabled: false }),
    mac('user.script.pinned', { name: 'Pinned', source: 'p', wasPinned: true }),
    mac(DEFAULT_SCRIPT_ID, { source: 'mac draft' }),
    mac('builtin.trim-trailing-whitespace', { kind: 'builtIn', isEnabled: false }),
  ] };
}

