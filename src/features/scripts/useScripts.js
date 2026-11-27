import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ScriptController } from './ScriptController.js';
import { ScriptPackageController } from './ScriptPackageController.js';
import { ScriptShareController } from './ScriptShareController.js';
import { ScriptPinnedRunController } from './ScriptPinnedRunController.js';
import { useScriptDemo } from './useScriptDemo.js';
import { getToolbarPinnedScripts, getScriptForSlot } from './scriptPinning.js';
import { scriptNativeMenuTarget } from './scriptNativeMenuTarget.js';
import { scriptEditorTarget } from './scriptEditorTarget.js';
import { getScriptLibraryStore } from './ScriptLibraryStore.js';
import { scriptPluginName, scriptPluginSummary, suggestedScriptCopyName, trimScriptName } from './scriptPluginPresentation.js';
import { prepareScriptLibraryRunTarget } from './scriptLibraryRunTarget.js';
import { scriptReportText } from './scriptReportText.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import { t, getLocale } from '../../i18n/zh-Hans.js';

export function useScripts({ session, split, runtime, beforeRun, onReport, onPackageCompleted, getExternalBusy = () => false }) {
  const callbacks = useRef(null), holder = useRef(null), packageHolder = useRef(null), pinnedHolder = useRef(null), shareHolder = useRef(null);
  callbacks.current = { split, beforeRun, onReport, onPackageCompleted, getExternalBusy };
  const [open, setOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [transitioning, setTransitioning] = useState(false);
  const transition = useRef(false), copyForm = useRef(null);
  const [saveCopy, setSaveCopy] = useState({ open: false, name: '', summary: '', saving: false, error: null, createdId: null, proposalId: null });
  copyForm.current = saveCopy;
  const [copyError, setCopyError] = useState(null);
  const libraryStore = getScriptLibraryStore(session.platform, { getLocale, t });
  const library = useSyncExternalStore(libraryStore.subscribe, libraryStore.getSnapshot);
  useLayoutEffect(() => libraryStore.retain(), [libraryStore]);
  const packageLease = getStableResource(packageHolder, [session], () => new ScriptPackageController({
    libraryStore, platform: session.platform, getLocale,
    getBlocked: () => runtime.current.blocked || callbacks.current.controller?.getSnapshot().busy
      || !!callbacks.current.controller?.getSnapshot().preview
      || transition.current || copyForm.current.open || copyForm.current.saving || callbacks.current.pinnedController?.protected()
      || callbacks.current.demoController?.protected() || callbacks.current.shareController?.protected(),
    getConfirmationBlocked: () => runtime.current.packageConfirmationBlocked
      || callbacks.current.controller?.getSnapshot().busy || !!callbacks.current.controller?.getSnapshot().preview
      || transition.current || copyForm.current.open || copyForm.current.saving || callbacks.current.pinnedController?.protected()
      || callbacks.current.demoController?.protected() || callbacks.current.shareController?.protected(),
    onImported: () => { setListOpen(false); setOpen(true); },
    onCompleted: event => callbacks.current.onPackageCompleted?.(event) }));
  const packageController = packageLease.resource;
  const packages = useSyncExternalStore(packageController.subscribe, packageController.getSnapshot);
  useLayoutEffect(() => packageLease.retain(), [packageLease]);
  const shareLease = getStableResource(shareHolder, [session], () => new ScriptShareController({ libraryStore,
    platform: session.platform, getLocale,
    getBlocked: () => (runtime.current.shareBlocked ?? runtime.current.blocked) || callbacks.current.getExternalBusy()
      || callbacks.current.controller?.getSnapshot().busy || !!callbacks.current.controller?.getSnapshot().preview
      || transition.current || copyForm.current.open || copyForm.current.saving || packageController.protected()
      || callbacks.current.pinnedController?.protected() || callbacks.current.demoController?.protected(),
  }));
  const shareController = shareLease.resource;
  callbacks.current.shareController = shareController;
  const share = useSyncExternalStore(shareController.subscribe, shareController.getSnapshot);
  useLayoutEffect(() => { const release = shareLease.retain(); void shareController.connect(); return release; }, [shareLease, shareController]);
  const lease = getStableResource(holder, [session], () => new ScriptController({ session, platform: session.platform,
    getTarget: snapshot => scriptEditorTarget(session, callbacks.current.split, snapshot?.role),
    getBlocked: () => runtime.current.blocked || callbacks.current.getExternalBusy() || packageController.protected() || callbacks.current.pinnedController?.protected()
      || callbacks.current.demoController?.protected() || shareController.protected(),
    getRunBlocked: () => (runtime.current.runBlocked ?? runtime.current.blocked) || callbacks.current.getExternalBusy()
      || packageController.protected() || callbacks.current.pinnedController?.protected()
      || callbacks.current.demoController?.protected() || shareController.protected(),
    onReport: report => callbacks.current.onReport?.(report) }));
  const controller = lease.resource;
  callbacks.current.controller = controller;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const pinnedLease = getStableResource(pinnedHolder, [session], () => new ScriptPinnedRunController({
    libraryStore, t,
    prepareTarget: () => prepareScriptLibraryRunTarget(session, scriptEditorTarget(session, callbacks.current.split),
      input => scriptEditorTarget(session, callbacks.current.split, input.role)),
    getBlocked: () => runtime.current.pinnedConfirmationBlocked || callbacks.current.getExternalBusy() || controller.getSnapshot().busy
      || !!controller.getSnapshot().preview || transition.current || packageController.protected() || copyForm.current.open
      || callbacks.current.demoController?.protected() || shareController.protected(),
    getConfirmationBlocked: () => runtime.current.pinnedConfirmationBlocked || controller.getSnapshot().busy
      || !!controller.getSnapshot().preview || transition.current || packageController.protected() || copyForm.current.open
      || callbacks.current.demoController?.protected() || shareController.protected(),
    onError: error => controller.fail(error),
    onRun: (id, expected) => {
      // Remove the closed confirmation only from the calculation guard.
      // File mutation and navigation remain blocked until React rechecks them.
      runtime.current.runBlockedWithoutAnnotations = !!runtime.current.pinnedConfirmationBlocked;
      return callbacks.current.actions.runPlugin(id, () => {
        const current = libraryStore.getSnapshot().plugins.find(item => item.id === id);
        return current?.isPinned && current.isEnabled && current.source === expected.source;
      });
    },
  }));
  const pinnedController = pinnedLease.resource;
  callbacks.current.pinnedController = pinnedController;
  const pinnedRun = useSyncExternalStore(pinnedController.subscribe, pinnedController.getSnapshot);
  useLayoutEffect(() => pinnedLease.retain(), [pinnedLease]);
  useLayoutEffect(() => { const release = lease.retain(); controller.connect(); return release; }, [lease, controller]);
  useLayoutEffect(() => { controller.reconcile(); });
  const demo = useScriptDemo({ session,
    getBlocked: () => runtime.current.demoBlocked || callbacks.current.getExternalBusy() || !scriptEditorTarget(session, callbacks.current.split)?.editor
      || !libraryStore.getSnapshot().ready || controller.getSnapshot().busy || !!controller.getSnapshot().preview
      || transition.current || copyForm.current.open || copyForm.current.saving
      || packageController.protected() || pinnedController.protected() || shareController.protected(),
    onSampleOpened: () => callbacks.current.split.focus('primary') });
  callbacks.current.demoController = demo.controller;
  const plugin = library.plugins.find(item => item.id === library.selectedId);
  const source = plugin?.source ?? '';
  const unavailable = () => callbacks.current.getExternalBusy() || controller.getSnapshot().busy || transition.current || copyForm.current.saving
    || packageController.protected() || pinnedController.protected() || demo.controller.protected() || shareController.protected();
  const pinningAllowed = () => !controller.disposed && !controller.getSnapshot().busy
    && !controller.getSnapshot().preview && !packageController.protected() && !pinnedController.protected()
    && !copyForm.current.open && !runtime.current.packageConfirmationBlocked && !demo.controller.protected() && !shareController.protected();
  const changePinning = async (method, value, id) => {
    if (unavailable() || !pinningAllowed()) return false;
    transition.current = true; setTransitioning(true);
    try { return await libraryStore[method](value, id ?? libraryStore.getSnapshot().selectedId, pinningAllowed); }
    finally { transition.current = false; setTransitioning(false); }
  };

  const run = (selection = false, target) => {
    const current = libraryStore.selected();
    if (unavailable()) return null;
    if (!libraryStore.getSnapshot().ready) { controller.fail({ code: 'scriptLibraryLoading' }); return null; }
    if (!current?.isEnabled) { controller.fail({ code: 'scriptDisabled' }); return null; }
    callbacks.current.beforeRun?.();
    // Flush the code independently; a storage failure keeps the memory source
    // runnable and visible as dirty, while the controller captures the body now.
    libraryStore.flush();
    setCopyError(null);
    return controller.run({ source: current.source, scriptId: current.id, scriptName: scriptPluginName(current, t) },
      { selection, target: target ?? scriptEditorTarget(session, callbacks.current.split) });
  };
  const updateForm = patch => { const next = { ...copyForm.current, ...patch }; copyForm.current = next; setSaveCopy(next); };
  const saveCurrentCopy = async input => {
    if (unavailable()) return false;
    const form = copyForm.current;
    updateForm({ ...(input ?? {}), saving: true, error: null });
    try {
      const result = await libraryStore.saveCopy({ name: input?.name ?? form.name, summary: input?.summary ?? form.summary,
        createdId: form.createdId, proposalId: form.proposalId });
      if (result.ok) { updateForm({ open: false, saving: false, createdId: null, proposalId: null, error: null }); return result.plugin; }
      updateForm({ saving: false, createdId: result.createdId ?? form.createdId,
        proposalId: result.proposalId ?? form.proposalId,
        ...(result.plugin ? { name: result.plugin.name, summary: result.plugin.summary } : {}),
        error: libraryStore.getSnapshot().warning ?? { code: 'scriptLibraryUnavailable' } });
      return false;
    } catch (error) { updateForm({ saving: false, error }); return false; }
  };
  const copy = async text => {
    const report = controller.getSnapshot().report;
    if (!report || typeof text !== 'string') return false;
    try {
      await session.platform.writeClipboardText({ text, columnBlockLineCount: null });
      const current = controller.getSnapshot().report === report;
      if (current) setCopyError(null);
      return current;
    } catch (error) {
      if (controller.getSnapshot().report === report) setCopyError(error);
      return false;
    }
  };
  const actions = {
    fail: controller.fail,
    openPanel: () => setOpen(true),
    hidePanel: () => setOpen(false),
    closePanel: () => { if (shareController.protected()) return; setOpen(false); controller.cancel(); libraryStore.flush(); },
    selectScript: async id => {
      if (unavailable()) return false;
      transition.current = true; setTransitioning(true);
      try { return await libraryStore.select(id); }
      finally { transition.current = false; setTransitioning(false); }
    },
    setSource: value => {
      if (!controller.getSnapshot().busy && !packageController.protected() && !pinnedController.protected()
        && !demo.controller.protected() && !shareController.protected()) libraryStore.setSource(value);
    },
    openDemo: () => {
      const selected = libraryStore.selected();
      if (!demo.controller.canOpen(selected)) return null;
      callbacks.current.beforeRun?.();
      return demo.controller.open(selected && { ...selected, name: scriptPluginName(selected, t) });
    },
    runCurrent: () => run(), runSelection: target => run(true, target),
    runPlugin: async (id, isAllowed = () => true) => {
      if (unavailable()) return null;
      let prepared;
      transition.current = true; setTransitioning(true);
      try {
        const target = scriptEditorTarget(session, callbacks.current.split);
        prepared = prepareScriptLibraryRunTarget(session, target, input => scriptEditorTarget(session, callbacks.current.split, input.role));
        if (!await libraryStore.select(id)) return null;
        if (!prepared.current() || !isAllowed()) { controller.fail({ code: 'scriptInputChanged' }); return null; }
        transition.current = false;
        return run(false, prepared.target);
      } catch (error) { controller.fail(error); return null; }
      finally { prepared?.dispose(); transition.current = false; setTransitioning(false); }
    },
    setEnabled: enabled => unavailable() ? Promise.resolve(false) : libraryStore.setEnabled(enabled),
    setPinned: (value, id) => changePinning('setPinned', value, id),
    setShortcutSlot: (value, id) => changePinning('setShortcutSlot', value, id),
    requestPinnedRun: pinnedController.request, closePinnedRun: pinnedController.close, confirmPinnedRun: pinnedController.confirm,
    runShortcut: slot => {
      const current = getScriptForSlot(libraryStore.getSnapshot().plugins, slot);
      return current && current.isEnabled ? actions.runPlugin(current.id,
        () => getScriptForSlot(libraryStore.getSnapshot().plugins, slot)?.id === current.id) : null;
    },
    runPinnedMenu: command => {
      const current = scriptNativeMenuTarget(command, libraryStore.getSnapshot());
      if (!current || !current.isEnabled) return null;
      return actions.runPlugin(current.id, () => {
        const latest = getScriptForSlot(libraryStore.getSnapshot().plugins, current.shortcutSlot);
        return latest?.id === current.id && latest.source === current.source;
      });
    },
    retryLibrary: () => unavailable() ? Promise.resolve(false) : libraryStore.retry(),
    flushLibrary: () => libraryStore.flush(),
    pickPackage: () => callbacks.current.getExternalBusy() ? Promise.resolve(false) : packageController.pick(), closePackage: packageController.close,
    confirmPackage: packageController.confirm, exportPackage: () => callbacks.current.getExternalBusy() ? Promise.resolve(false) : packageController.export(),
    sharePackage: shareController.share, retryShareTargets: shareController.loadTargets,
    openList: () => setListOpen(true), closeList: () => setListOpen(false),
    openSaveCopy: () => {
      if (unavailable() || !libraryStore.getSnapshot().ready) return;
      const selected = libraryStore.selected();
      updateForm({ open: true, name: suggestedScriptCopyName(selected, libraryStore.getSnapshot().plugins, t),
        summary: trimScriptName(scriptPluginSummary(selected, t)) || t('app.user_saved_script'),
        saving: false, error: null, createdId: null, proposalId: null });
    },
    closeSaveCopy: () => { if (!copyForm.current.saving) updateForm({ open: false }); },
    setSaveName: name => { if (!copyForm.current.saving && !copyForm.current.createdId) updateForm({ name }); },
    setSaveSummary: summary => { if (!copyForm.current.saving && !copyForm.current.createdId) updateForm({ summary }); },
    saveCopy: saveCurrentCopy, confirmSaveCopy: () => saveCurrentCopy(),
    cancel: () => controller.cancel(), closePreview: () => controller.closePreview(),
    applyPreview: () => controller.applyPreview(),
    closeReport: () => { controller.closeReport(); setCopyError(null); },
    revealDiagnostic: diagnostic => controller.revealDiagnostic(diagnostic),
    copyReport: () => copy(scriptReportText(controller.getSnapshot().report)),
    copyLogs: () => copy(controller.getSnapshot().report?.result.logs.join('\n')),
    copyText: text => copy(text ?? controller.getSnapshot().report?.result.copyText),
  };
  callbacks.current.actions = actions;
  const busy = snapshot.busy || transitioning;
  const isExternalBlocked = () => !!runtime.current.externalBlocked || controller.getSnapshot().busy
    || !!controller.getSnapshot().preview || transition.current || copyForm.current.open || copyForm.current.saving
    || packageController.protected() || pinnedController.protected() || demo.controller.protected() || shareController.protected()
    || !libraryStore.getSnapshot().ready || libraryStore.getSnapshot().loading || libraryStore.getSnapshot().saving;
  return { controller, packageController, packages, shareController, share, pinnedController, pinnedRun, demo, libraryStore, library, saveCopy, isExternalBlocked,
    pinnedPlugins: getToolbarPinnedScripts(library.plugins),
    snapshot: { ...snapshot, busy, copyError, library, packages, share }, actions,
    list: { open: listOpen, plugins: library.plugins, selectedId: library.selectedId, ready: library.ready,
      busy: busy || packages.busy || packages.open || share.busy || pinnedRun.open || demo.controller.protected(), saving: library.saving, loading: library.loading, dirty: library.dirty, writable: library.writable,
      error: library.warning, library },
    panel: { ...snapshot, busy: busy || pinnedRun.open, demoProtected: demo.controller.protected(),
      canOpenDemo: demo.controller.canOpen(plugin), open, selectedId: library.selectedId, plugins: library.plugins, selectedPlugin: plugin,
      source, library, saveCopy, packages, share, error: copyError ?? snapshot.error } };
}
