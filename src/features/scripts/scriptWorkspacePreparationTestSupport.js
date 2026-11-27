import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transform } from 'esbuild';
import { ScriptController } from './ScriptController.js';
import { ScriptPackageController } from './ScriptPackageController.js';
import { ScriptShareController } from './ScriptShareController.js';
import { ScriptPinnedRunController } from './ScriptPinnedRunController.js';
import { ScriptDemoController } from './ScriptDemoController.js';
import { runScriptDemoCommand } from './scriptDemoCommands.js';
import * as pinning from './scriptPinning.js';
import { scriptNativeMenuTarget } from './scriptNativeMenuTarget.js';
import { getStableResource } from '../editor/reactResourceLifetime.js';
import * as preparation from './scriptWorkspacePreparation.js';
import { scriptEditorTarget } from './scriptEditorTarget.js';
import * as actionTargets from '../layout/actionTarget.js';
import * as computationGuards from '../layout/scriptComputationGuards.js';
import { isEditorTargetValid } from '../split/editorTarget.js';
import { scriptFixture, createTestDiffClient } from './scriptTestSupport.js';
import { getScriptLibraryStore } from './ScriptLibraryStore.js';
import * as pluginPresentation from './scriptPluginPresentation.js';
import { prepareScriptLibraryRunTarget } from './scriptLibraryRunTarget.js';
import { libraryPlatformFixture } from './scriptLibraryTestSupport.js';
import { JSONPreviewController } from '../jsonPreview/JSONPreviewController.js';
import * as jsonPreviewTarget from '../jsonPreview/jsonPreviewTarget.js';
import * as structuredPreviewTarget from '../structuredPreview/previewTarget.js';
import * as previewTarget from '../preview/previewTarget.js';
import * as markdownClipboard from '../markdownPreview/markdownPreviewClipboard.js';
import * as jsonPreviewCommands from '../jsonPreview/jsonPreviewCommands.js';
import * as jsonClipboard from '../jsonExplorer/jsonExplorerClipboard.js';
import * as jsonFormatting from '../jsonFormatting/JSONFormatting.js';
import * as workspaceExtensions from '../layout/workspaceExtensions.js';
import { isExportAction } from '../export/exportActions.js';
import * as extensions from '../../extensions.js';
import { handleMarkdownModalCommand } from '../markdownEditing/markdownModalCommands.js';

// A file-writing workspace extension (like the paid edition's batch scripts),
// driven by the current fixture's flags.
let writer = null;
extensions.registerExtension({ id: 'test-file-writer', workspace: [() => writer?.() ?? {}] });

const paths = ['../layout/DocumentWorkspace.jsx', './useScripts.js', '../layout/useAppActions.js', './scriptCodeCommands.js', './useScriptDemo.js', '../preview/useDocumentPreview.js'];
const sources = await Promise.all(paths.map(async path => {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const code = (await transform(source, { loader: path.endsWith('.jsx') ? 'jsx' : 'js', format: 'cjs' })).code;
  return { source, code };
}));

// Execute the actual root wiring, script/JSON hooks, and controllers. Unrelated
// services and visual components are absent; React state waits for explicit render.
function evaluate({ source, code }, overrides, react, page) {
  const modules = { react };
  for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*'([^']+)'/g)) {
    if (match[2] === 'react') continue;
    modules[match[2]] = Object.fromEntries(match[1].split(',').map(name => [name.trim(), () => {}]));
  }
  for (const match of source.matchAll(/import\s*'([^']+)'/g)) modules[match[1]] = {};
  Object.assign(modules, overrides);
  const module = { exports: {} };
  new vm.Script(code).runInContext(vm.createContext({ module, exports: module.exports, React: react,
    document: page, navigator: { platform: 'Linux' }, setTimeout, clearTimeout, queueMicrotask,
    require: id => {
      if (!Object.hasOwn(modules, id)) throw new Error(`Missing workspace fixture: ${id}`);
      return modules[id];
    } }));
  return module.exports;
}

export function workspaceScriptFixture() {
  const file = scriptFixture({ documents: [{ id: 'source', name: 'source.txt', text: 'first\n    foo\nlast' }] });
  const libraryIO = libraryPlatformFixture();
  file.session.platform = { ...file.session.platform, ...file.native, ...libraryIO.platform,
    async pickScriptPackage() { return null; }, async exportScriptPackage() { return null; },
    async listScriptShareTargets() { return [{ id: 'system', titleKey: 'app.share_script' }]; },
    async shareScriptPackage() { return { status: 'requested', fileName: 'shared.nppscript' }; } };
  const flags = { annotationPanel: null, annotationMenu: null, dialog: null, comparison: null,
    actionBusy: false, restoring: false, executing: false, historyOpen: false, historyRestoring: false,
    batchApplying: false, batchExecuting: false, batchFileOperation: null };
  const calls = { closeAnnotations: 0, closeSearch: 0, modes: [], packageCompletions: [], batchCloseCancels: 0 };
  const writing = () => flags.batchApplying || flags.batchExecuting;
  writer = () => ({ fileOperation: writing(), blocksScriptComputation: flags.batchApplying,
    ownsFileOperation: pending => flags.batchExecuting && pending === flags.batchFileOperation,
    handleAction: async id => {
      if (id !== 'close-workspace' || !writing()) return false;
      calls.batchCloseCancels++; return true;
    } });
  let cursor = 0, scripts, action, runtime;
  const slots = [], effects = [], cleanups = new Map(), page = { activeElement: null };
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useRef(initial) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useState(initial) {
      const index = cursor++;
      slots[index] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [slots[index].value, value => { slots[index].value = typeof value === 'function' ? value(slots[index].value) : value; }];
    },
    useMemo: callback => callback(), useEffect: () => {},
    useSyncExternalStore(_subscribe, getSnapshot) { cursor++; return getSnapshot(); },
    useLayoutEffect(callback, dependencies) {
      const index = cursor++, prior = slots[index];
      if (!prior || !dependencies || dependencies.some((value, item) => value !== prior[item])) {
        slots[index] = dependencies;
        effects.push(() => { cleanups.get(index)?.(); cleanups.set(index, callback()); });
      }
    },
  };
  const { useScriptDemo } = evaluate(sources[4], {
    './ScriptDemoController.js': { ScriptDemoController: class extends ScriptDemoController {
      constructor(options) { super({ ...options, diffClient: createTestDiffClient() }); }
    } }, '../editor/reactResourceLifetime.js': { getStableResource },
  }, react, page);
  const { useDocumentPreview } = evaluate(sources[5], {
    '../structuredPreview/StructuredPreviewController.js': { StructuredPreviewController: JSONPreviewController },
    './previewTarget.js': previewTarget, '../editor/reactResourceLifetime.js': { getStableResource },
  }, react, page);
  const { useScripts } = evaluate(sources[1], {
    './useScriptDemo.js': { useScriptDemo },
    './ScriptController.js': { ScriptController: class extends ScriptController {
      constructor(options) { super({ ...options, diffClient: createTestDiffClient() }); }
    } }, './scriptEditorTarget.js': { scriptEditorTarget },
    './ScriptPackageController.js': { ScriptPackageController },
    './ScriptShareController.js': { ScriptShareController },
    './ScriptPinnedRunController.js': { ScriptPinnedRunController }, './scriptPinning.js': pinning,
    './scriptNativeMenuTarget.js': { scriptNativeMenuTarget },
    './ScriptLibraryStore.js': { getScriptLibraryStore }, './scriptPluginPresentation.js': pluginPresentation,
    './scriptLibraryRunTarget.js': { prepareScriptLibraryRunTarget },
    './scriptReportText.js': { scriptReportText: () => '' },
    '../editor/reactResourceLifetime.js': { getStableResource }, '../../i18n/zh-Hans.js': { t: key => key, getLocale: () => 'en' },
  }, react, page);
  const codeCommands = evaluate(sources[3], {}, react, page);
  const { useAppActions } = evaluate(sources[2], {
    './scriptComputationGuards.js': computationGuards,
    './workspaceExtensions.js': workspaceExtensions, '../export/exportActions.js': { isExportAction },
    '../../extensions.js': extensions,
    '../markdownEditing/markdownModalCommands.js': { handleMarkdownModalCommand: args => handleMarkdownModalCommand({ ...args, root: page }) },
    '../scripts/scriptDemoCommands.js': { runScriptDemoCommand },
    '../scripts/scriptCodeCommands.js': codeCommands,
    '../split/editorTarget.js': { isEditorTargetValid }, './actionTarget.js': actionTargets,
    '../editor/commandCatalog.js': { editorCommands: [] },
    '../jsonExplorer/jsonExplorerClipboard.js': { runJSONExplorerClipboardCommand: args =>
      jsonClipboard.runJSONExplorerClipboardCommand({ ...args, root: page }) },
    '../jsonPreview/jsonPreviewCommands.js': { isJSONPreviewFocused: () => jsonPreviewCommands.isJSONPreviewFocused(page) },
    '../markdownPreview/markdownPreviewClipboard.js': {
      markdownPreviewFocused: () => markdownClipboard.markdownPreviewFocused(page),
      runMarkdownPreviewClipboardCommand: args => markdownClipboard.runMarkdownPreviewClipboardCommand({ ...args, root: page }),
    },
    '../../i18n/zh-Hans.js': { t: key => key, errorMessage: error => error.code },
  }, react, page);
  const noop = () => {}, store = { getSnapshot: () => ({ open: flags.historyOpen, restoring: flags.historyRestoring }),
    getItems: () => [], preferredScope: () => 'document', setTemporarilyHidden: noop };
  const annotations = () => ({ panel: flags.annotationPanel, menu: flags.annotationMenu, store,
    close() { calls.closeAnnotations++; flags.annotationPanel = null; flags.annotationMenu = null; } });
  const search = { snapshot: { open: false, busy: false }, controller: {
    closePanel: () => { calls.closeSearch++; }, clearNotice: noop, getSnapshot: () => ({ busy: false }) } };
  const { DocumentWorkspace } = evaluate(sources[0], {
    '../preview/useDocumentPreview.js': { useDocumentPreview }, '../preview/previewTarget.js': previewTarget,
    '../markdownPreview/useMarkdownPreview.js': { useMarkdownPreview: () => ({ enabled: false, controller: {} }) },
    '../markdownEditing/useMarkdownEditing.js': { useMarkdownEditing: () => ({ controller: { getSnapshot: () => ({}) } }) },
    '../markdownImages/useMarkdownImages.js': { useMarkdownImages: () => ({ open: false, controller: { externalActions: {} } }) },
    '../sqlPreview/useSQLTablePreview.js': { useSQLTablePreview: () => ({ enabled: true, setEnabled() {} }) },
    '../migration/useMacImport.js': { useMacImport: () => ({ open: false, controller: { open() {} } }) },
    '../htmlPreview/useHTMLPreview.js': { useHTMLPreview: () => ({ enabled: false, controller: {} }) },
    '../markdownInspection/useMarkdownInspection.js': { useMarkdownInspection: () => ({ open: false, controller: { getSnapshot: () => ({ open: false }) } }) },
    '../jsonPreview/jsonPreviewTarget.js': jsonPreviewTarget,
    '../structuredPreview/previewTarget.js': structuredPreviewTarget,
    // This fixture tests script/root operation protection, not YAML syntax checking.
    '../editor/yamlLanguageSupport.js': { activateYAMLSupport: () => ({ dispose() {} }) },
    '../xmlValidation/useXMLValidation.js': { useXMLValidation: () => ({ snapshot: null, actions: {}, controller: {} }) },
    './workspaceExtensions.js': workspaceExtensions, '../export/exportActions.js': { isExportAction },
    '../../extensions.js': extensions,
    '../jsonFormatting/JSONFormatting.js': jsonFormatting,
    '../scripts/useScripts.js': { useScripts(props) { runtime = props.runtime; scripts = useScripts(props); return scripts; } },
    '../scriptWindow/useScriptWindowHost.js': { useScriptWindowHost: () => ({
      host: null, state: { active: false, opening: false, error: null }, ownsPanel: false,
    }) },
    '../externalFiles/useExternalOpenFiles.js': { useExternalOpenFiles: () => ({ busy: false,
      controller: { getSnapshot: () => ({ busy: false }) } }) },
    '../scripts/scriptWorkspacePreparation.js': preparation,
    './useAppActions.js': { useAppActions(props) {
      const result = useAppActions(props); action = result.action;
      return { ...result, busy: flags.actionBusy || result.busy };
    } },
    './scriptComputationGuards.js': computationGuards,
    './useAppearance.js': { useAppearance: () => ({ appearance: {}, update: noop, toggle: noop }) },
    '../dialogs/useDialogs.js': { useDialogs: () => ({ dialog: flags.dialog }) },
    '../split/useSplitEditors.js': { useSplitEditors: () => file.split },
    '../workspace/useWorkspace.js': { useWorkspace: () => ({ store }) },
    '../comparison/useDocumentComparison.js': { useDocumentComparison: () => ({ comparison: flags.comparison }) },
    '../comparison/useWorkspaceComparison.js': { useWorkspaceComparison: () => ({}) },
    '../workspace/useWorkspaceFileOperations.js': { useWorkspaceFileOperations: () => ({}) },
    './useAnnotationControls.js': { useAnnotationControls: annotations },
    '../notifications/useNotifications.js': { useNotifications: () => ({ store: {
      scriptPackageCompleted: event => calls.packageCompletions.push(event) } }) },
    '../search/useEditorSearch.js': { useEditorSearch: () => search },
    '../folderSearch/useFolderSearch.js': { useFolderSearch: () => ({ store: { ...store, cancelNavigation: noop } }) },
    '../folderReplace/useFolderReplace.js': { useFolderReplace: () => ({ executing: flags.executing,
      store: { getSnapshot: () => ({ executing: flags.executing }) } }) },
    '../batchHistory/useBatchHistory.js': { useBatchHistory: () => ({ open: flags.historyOpen, restoring: flags.historyRestoring, store }) },
    '../focus/useFocusModes.js': { useFocusModes: () => ({ mode: 'normal', preferences: {}, select: mode => calls.modes.push(mode) }) },
    '../focus/focusPreferences.js': { minimalColors: () => ({}) },
    '../snippets/useSnippets.js': { useSnippets: () => ({ snippets: [] }) },
    '../documents/useAutoSave.js': { useAutoSave: () => ({}) },
    '../editor/useLargeFileNotice.js': { useLargeFileNotice: () => ({}) },
    '../../i18n/zh-Hans.js': { t: key => key }, '../../platform/desktop.js': { desktopAvailable: true },
  }, react, page);
  const fixture = {
    ...file, flags, calls, libraryIO, page,
    get scripts() { return scripts; }, get runtime() { return runtime; },
    action: (...args) => action(...args),
    async ready() { await scripts.libraryStore.connect(); fixture.render(); },
    render() {
      cursor = 0;
      const active = file.entry.metadata;
      DocumentWorkspace({ session: file.session, documents: [active], activeId: file.session.activeId,
        active, restoring: flags.restoring });
      effects.splice(0).forEach(callback => callback());
      return scripts;
    },
    dispose() { cleanups.forEach(cleanup => cleanup?.()); scripts.shareController.dispose(); scripts.demo.controller.dispose(); scripts.controller.dispose(); scripts.packageController.dispose(); scripts.pinnedController.dispose(); file.dispose(); },
  };
  fixture.render();
  return fixture;
}
