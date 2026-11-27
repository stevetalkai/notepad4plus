import { useEffect, useLayoutEffect, useMemo } from 'react';
import { desktop, desktopAvailable } from '../../platform/desktop.js';
import { scriptShortcutAction } from '../../platform/scriptShortcuts.js';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { setSessionLocale } from '../../i18n/localeStore.js';
import { useLocale } from '../../i18n/useLocale.js';
import { IconPackProvider } from '../icons/IconPackContext.jsx';
import { applyAppearance } from '../themes/themeApplication.js';
import { EditorThemeProvider } from '../themes/EditorThemeContext.jsx';
import { runTextFieldClipboardCommand } from '../editor/textFieldClipboard.js';
import { ScriptPanel } from '../scripts/ScriptPanel.jsx';
import { ScriptPackageImportDialog } from '../scripts/ScriptPackageImportDialog.jsx';
import { ScriptDemoDialog } from '../scripts/ScriptDemoDialog.jsx';
import { copyScriptDemoSelection } from '../scripts/scriptDemoClipboard.js';
import { useScriptWindowClient } from './useScriptWindowClient.js';
import './scriptWindow.css';

const codeCommands = new Set(['copy', 'cut', 'paste', 'undo', 'redo', 'select-all', 'find', 'replace']);
const noArgumentActions = ['openSaveCopy', 'saveCopy', 'closeSaveCopy', 'pickPackage', 'closePackage',
  'confirmPackage', 'exportPackage', 'retryShareTargets', 'openDemo', 'retryLibrary', 'cancel', 'closePanel', 'runCurrent'];
function unwrap(result) {
  if (!result?.accepted) throw result?.error ?? { code: 'scriptWindowUnavailable' };
  return result.value;
}

export function ScriptWindowApp({ platform = desktop }) {
  const snapshot = useScriptWindowClient(platform), { client, state } = snapshot;
  useLocale();
  const appearance = state?.appearance;
  useLayoutEffect(() => { if (state?.locale) setSessionLocale(state.locale); }, [state?.locale]);
  useLayoutEffect(() => {
    if (!appearance) return;
    applyAppearance(document.documentElement, appearance);
  }, [appearance]);
  const clipboardPlatform = useMemo(() => ({
    readClipboardText: async () => unwrap(await client.action('readClipboardText')),
    writeClipboardText: async request => unwrap(await client.action('writeClipboardText', {
      text: request.text, columnBlockLineCount: null,
    })),
  }), [client]);
  const selectedId = state?.panel.selectedId;
  const actions = useMemo(() => {
    const action = (name, ...args) => client.selectedAction(selectedId, name, ...args);
    return {
      ...Object.fromEntries(noArgumentActions.map(name => [name, () => action(name)])),
      selectScript: id => action('selectScript', id),
      setSource: source => client.setSource(selectedId, source),
      setEnabled: value => action('setEnabled', value),
      setPinned: (value, id) => action('setPinned', value, id),
      setShortcutSlot: (value, id) => action('setShortcutSlot', value, id),
      setSaveName: value => action('setSaveName', value),
      setSaveSummary: value => action('setSaveSummary', value),
      sharePackage: target => action('sharePackage', target),
      // Extension actions run in the main window; the reply is plain data.
      extension: async (name, ...args) => unwrap(await action('extension', name, ...args)),
    };
  }, [client, selectedId]);
  const demoActions = useMemo(() => ({
    close: () => client.action('demo.close'), run: () => client.action('demo.run'),
    selectDetail: tab => client.action('demo.selectDetail', tab),
    openSample: () => client.action('demo.openSample'),
    copyOriginal: async () => unwrap(await client.action('demo.copyOriginal')),
    copyOutput: async () => unwrap(await client.action('demo.copyOutput')),
    fail: error => client.action('demo.fail', { code: error?.code ?? 'scriptWindowUnavailable' }),
  }), [client]);
  useEffect(() => {
    let disposed = false, remove;
    const menu = async id => {
      if (disposed) return;
      try {
        if (id.startsWith('script-menu:')) { await client.action('runPinnedMenu', id); return; }
        if (id === 'close' || id === 'scripts') { await client.action('closePanel'); return; }
        if (id === 'quit') {
          if ((await client.flush()).accepted && !disposed) await platform.requestMainQuit();
          return;
        }
        if (!codeCommands.has(id)) return;
        const page = document, active = page.activeElement;
        const focusedCode = active?.closest?.('[data-script-code-editor]');
        if (focusedCode) { await focusedCode.scriptCodeCommand?.(id); return; }
        if (await runTextFieldClipboardCommand({ id, platform: clipboardPlatform, target: active })) return;
        if (id === 'select-all' && ['INPUT', 'TEXTAREA'].includes(active?.tagName)
          && !active.closest('[data-script-code-editor]')) { active.select(); return; }
        const demo = page.querySelector('.script-demo-dialog[open]');
        if (id === 'copy' && demo && await copyScriptDemoSelection({ platform: clipboardPlatform, root: demo })) return;
        // Other child dialogs must never redirect edit commands into background code.
        if (page.querySelector('dialog[open]')) return;
        const host = active?.closest?.('[data-script-code-editor]') ?? page.querySelector('[data-script-code-editor]');
        host?.scriptCodeFocus?.();
        await host?.scriptCodeCommand?.(id);
      } catch (error) { if (!disposed) client.fail(error); }
    };
    Promise.resolve().then(() => platform.onMenu(menu)).then(unlisten => {
      if (disposed) unlisten(); else remove = unlisten;
    }).catch(error => { if (!disposed) client.fail(error); });
    return () => { disposed = true; remove?.(); };
  }, [platform, client, clipboardPlatform]);
  useEffect(() => {
    const keyDown = event => {
      if (event.defaultPrevented || event.keyCode === 229) return;
      // Native macOS menu accelerators already send the action once.
      if (desktopAvailable && /Mac/.test(navigator.platform)) return;
      const id = scriptShortcutAction(event, navigator.platform);
      if (!id) return;
      event.preventDefault(); event.stopPropagation();
      void client.action('runShortcut', Number(id.at(-1)));
    };
    window.addEventListener('keydown', keyDown, true);
    return () => window.removeEventListener('keydown', keyDown, true);
  }, [client]);
  if (!state) return <main className="script-window-loading" role={snapshot.error ? 'alert' : 'status'}>
    {snapshot.error ? errorMessage(snapshot.error) : t('app.workspace_loading')}</main>;
  const saveCopy = state.saveCopy?.open && snapshot.error ? { ...state.saveCopy, error: snapshot.error } : state.saveCopy;
  const packages = state.packages?.open && snapshot.error ? { ...state.packages, error: snapshot.error } : state.packages;
  const demo = state.demo?.open && snapshot.error ? { ...state.demo, error: snapshot.error } : state.demo;
  const panel = { ...state.panel, open: true, saveCopy,
    clientBlocked: snapshot.sourceBlocked || snapshot.actionPending, clientBusy: snapshot.actionPending };
  return <EditorThemeProvider appearance={appearance ?? {}}><IconPackProvider id={appearance?.iconPackId}><main className="script-window-app">
    <ScriptPanel state={panel} actions={actions} appearance={appearance} clipboardPlatform={clipboardPlatform} windowed />
    <ScriptPackageImportDialog state={packages} actions={actions} />
    <ScriptDemoDialog state={demo} actions={demoActions} clipboardPlatform={clipboardPlatform} />
    {snapshot.error && !saveCopy?.open && !packages?.open && !demo?.open
      && <p className="script-window-client-error" role="alert">{errorMessage(snapshot.error)}</p>}
  </main></IconPackProvider></EditorThemeProvider>;
}
