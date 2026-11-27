import { ScriptPackageController } from './ScriptPackageController.js';
import { libraryPlatformFixture } from './scriptLibraryTestSupport.js';

export const scriptPackage = extra => ({ fileName: 'example.npscript', name: 'Imported', summary: 'description',
  source: 'function run(ctx) { return ctx.text; }', categoryRawValue: 'lineOps', schemaVersion: 1,
  exportedAt: '2026-10-04T00:00:00Z', ...extra });

export async function packageFixture(overrides = {}) {
  const native = libraryPlatformFixture(overrides), store = native.createStore();
  await store.connect();
  const picks = [], exports = [], completed = [], imported = [];
  const state = { blocked: false, confirmationBlocked: false, candidate: scriptPackage(), exported: { fileName: 'saved.npscript' } };
  const platform = {
    async pickScriptPackage(request) { picks.push(request); return state.candidate; },
    async exportScriptPackage(request) { exports.push(request); return state.exported; },
  };
  const controller = new ScriptPackageController({ libraryStore: store, platform, getLocale: () => 'sv',
    getBlocked: () => state.blocked, getConfirmationBlocked: () => state.confirmationBlocked,
    onImported: plugin => imported.push(plugin), onCompleted: event => completed.push(event) });
  return { native, store, controller, platform, state, picks, exports, completed, imported };
}
