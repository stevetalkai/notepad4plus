const failure = code => ({ accepted: false, error: { code } });
const changed = () => failure('scriptWindowChanged');
const selectionActions = new Set(['setEnabled', 'openSaveCopy', 'saveCopy', 'exportPackage', 'sharePackage', 'openDemo', 'runCurrent']);
const normalActions = {
  selectScript: ['string'], setEnabled: ['boolean'], setPinned: ['boolean', 'optionalString'],
  setShortcutSlot: ['slot', 'optionalString'], openSaveCopy: [], setSaveName: ['string'],
  setSaveSummary: ['string'], saveCopy: [], closeSaveCopy: [], pickPackage: [], closePackage: [],
  confirmPackage: [], exportPackage: [], sharePackage: ['target'], retryShareTargets: [],
  openDemo: [], retryLibrary: [], cancel: [], runCurrent: [], runPinnedMenu: ['string'], runShortcut: ['slot'],
};
const demoActions = {
  'demo.close': ['close', []], 'demo.run': ['run', []], 'demo.selectDetail': ['selectDetail', ['detail']],
  'demo.openSample': ['openSample', []], 'demo.copyOriginal': ['copyOriginal', []],
  'demo.copyOutput': ['copyOutput', []], 'demo.fail': ['fail', ['error']],
};
function valid(value, kind) {
  if (kind === 'string') return typeof value === 'string';
  if (kind === 'optionalString') return value == null || typeof value === 'string';
  if (kind === 'boolean') return typeof value === 'boolean';
  if (kind === 'slot') return value === null || Number.isInteger(value) && value >= 1 && value <= 9;
  if (kind === 'target') return ['system', 'email', 'openWith'].includes(value);
  if (kind === 'detail') return ['diff', 'report'].includes(value);
  if (kind === 'error') return value && typeof value.code === 'string' && value.code.length <= 128;
  return false;
}
function validArgs(args, rules) {
  return Array.isArray(args) && args.length <= rules.length
    && rules.every((rule, index) => valid(args[index], rule));
}

export async function performScriptWindowAction({ scripts, platform, request, close, quit, flushReply }) {
  if (!request || typeof request.name !== 'string' || !request.payload || typeof request.payload !== 'object') {
    return failure('scriptWindowUnavailable');
  }
  const { name, payload } = request;
  if (name === 'setSource') {
    const { id, source, expectedSource } = payload;
    if (typeof id !== 'string' || typeof source !== 'string' || typeof expectedSource !== 'string') return changed();
    const plugin = scripts.libraryStore.getSnapshot().plugins.find(item => item.id === id);
    if (!plugin?.editable || plugin.source !== expectedSource) return changed();
    if (scripts.controller.getSnapshot().busy || scripts.shareController.protected()
      || scripts.packageController.protected() || scripts.pinnedController.protected() || scripts.demo.controller.protected()) {
      return failure('scriptWindowUnavailable');
    }
    if (source !== plugin.source && !scripts.libraryStore.setSourceFor(id, source, expectedSource)) return changed();
    return { accepted: true, id, source };
  }
  const args = payload.args;
  if (name === 'quit') return { accepted: true, afterReply: quit };
  if (name === 'flush') {
    const report = args?.[0];
    if (report?.accepted === false) {
      const result = failure(report.error?.code === 'scriptWindowChanged' ? 'scriptWindowChanged' : 'scriptWindowUnavailable');
      flushReply?.(report.id, result); return result;
    }
    const accepted = await scripts.libraryStore.flush();
    const result = accepted ? { accepted: true } : failure('scriptLibraryWrite');
    flushReply?.(report?.id, result); return result;
  }
  if (name === 'closePanel') {
    await scripts.libraryStore.flush();
    // The main store retains unsaved memory if persistence fails. Closing the
    // code window never cancels an ordinary script, matching the original app.
    return { accepted: true, afterReply: close };
  }
  if (name === 'readClipboardText') return { accepted: true, value: await platform.readClipboardText() };
  // Actions of extension script panel sections run in the main window with its
  // panel state, for the script that is still selected; replies are plain data.
  if (name === 'extension') {
    const [action, ...rest] = Array.isArray(args) ? args : [];
    const handler = typeof action === 'string' && Object.hasOwn(scripts.extensionActions ?? {}, action)
      ? scripts.extensionActions[action] : null;
    if (!handler) return failure('scriptWindowUnavailable');
    if (payload.selectedId !== scripts.libraryStore.getSnapshot().selectedId) return changed();
    return { accepted: true, value: await handler(scripts.panel, ...rest) };
  }
  if (name === 'writeClipboardText') {
    const item = args?.[0];
    if (!item || typeof item.text !== 'string' || item.columnBlockLineCount !== null) return failure('scriptWindowUnavailable');
    await platform.writeClipboardText({ text: item.text, columnBlockLineCount: null });
    return { accepted: true };
  }
  if (selectionActions.has(name) || ['setPinned', 'setShortcutSlot'].includes(name) && !args?.[1]) {
    if (payload.selectedId !== scripts.libraryStore.getSnapshot().selectedId) return changed();
  }
  const demo = demoActions[name];
  const rules = demo ? demo[1] : normalActions[name];
  if (!rules || !validArgs(args, rules)) return failure('scriptWindowUnavailable');
  const normalized = args.map((value, index) => rules[index] === 'optionalString' && value === null ? undefined : value);
  const result = await (demo ? scripts.demo.actions[demo[0]] : scripts.actions[name])(...normalized);
  if (result === false) return failure('scriptWindowUnavailable');
  return { accepted: true };
}
