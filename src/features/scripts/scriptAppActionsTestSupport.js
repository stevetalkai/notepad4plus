import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transform } from 'esbuild';
import { createMonacoBaseAPI } from 'monaco-editor/esm/vs/editor/common/services/editorBaseApi.js';
import * as commandCatalog from '../editor/commandCatalog.js';
import { convertIndentation } from '../editor/textTransforms.js';
import { documentText } from '../documents/formatOperations.js';
import * as targets from '../layout/actionTarget.js';
import { isEditorTargetValid } from '../split/editorTarget.js';
import { runTextFieldClipboardCommand } from '../editor/textFieldClipboard.js';
import { runSideBySideClipboardCommand } from '../textDiff/sideBySideClipboard.js';
import { runScriptDemoCommand } from './scriptDemoCommands.js';
import { runJSONExplorerClipboardCommand } from '../jsonExplorer/jsonExplorerClipboard.js';
import { isJSONPreviewFocused } from '../jsonPreview/jsonPreviewCommands.js';
import * as markdownClipboard from '../markdownPreview/markdownPreviewClipboard.js';
import * as scriptComputationGuards from '../layout/scriptComputationGuards.js';
import * as workspaceExtensions from '../layout/workspaceExtensions.js';
import { isExportAction } from '../export/exportActions.js';
import * as extensions from '../../extensions.js';
import { handleMarkdownModalCommand } from '../markdownEditing/markdownModalCommands.js';
import * as groupActions from '../split/groupActions.js';
import * as textTransforms from '../textActions/runTextTransform.js';
import * as plainTextImagePaste from '../markdownImages/plainTextImagePaste.js';
import * as toolbarVisibility from '../toolbar/ToolbarVisibilityStore.js';

// Execute the actual hook and command dispatchers, not copied guard logic.
// Only unrelated services and the absent DOM/editor view are replaced.
const compile = async path => (await transform(await readFile(new URL(path, import.meta.url), 'utf8'),
  { loader: 'js', format: 'cjs' })).code;
const [hookSource, codeSource, editorSource] = await Promise.all([
  compile('../layout/useAppActions.js'), compile('./scriptCodeCommands.js'), compile('../editor/editorCommands.js'),
]);

function evaluate(source, modules, document) {
  const module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, document,
    setTimeout: callback => callback(), require(id) {
      if (!Object.hasOwn(modules, id)) throw new Error(`Missing action fixture: ${id}`);
      return modules[id];
    } });
  new vm.Script(source).runInContext(context);
  return module.exports;
}

export function scriptActionFixture(kind = 'report', overrides = {}) {
  const calls = { closePanel: 0, closeReport: 0, closePreview: 0, closeBody: 0, bodyMutations: 0,
    bodyCommands: [], bodyClipboard: [], textFieldClipboard: [], clipboardWrites: [], errors: [], focuses: 0,
    closeSaveCopy: 0, prepareQuit: 0, destroy: 0 };
  const page = { activeElement: null };
  const reportHost = {}, codeHost = { scriptCodeCommand: async () => true }, panelHost = {};
  const field = { tagName: 'TEXTAREA', value: '报告😀正文', selectionStart: 2, selectionEnd: 4,
    selectionDirection: 'forward', readOnly: true, disabled: false, isConnected: true, ownerDocument: page,
    classList: { contains: () => false }, getAttribute: () => '',
    closest(selector) {
      if (kind === 'code' && selector === '[data-script-code-editor]') return codeHost;
      if (kind === 'code' && selector === '.script-panel') return panelHost;
      if (kind === 'report' && selector === '.script-report-panel') return reportHost;
      return null;
    },
    select() { this.selectionStart = 0; this.selectionEnd = this.value.length; },
    setRangeText() { throw new Error('A readonly report must never be edited'); },
  };
  page.activeElement = field;
  let bodyText = '    original body';
  const model = { getValue: () => bodyText, isDisposed: () => false,
    replaceUndoable(text) { calls.bodyMutations++; bodyText = text; } };
  const editor = { getModel: () => model, getRawOptions: () => ({ readOnly: false }),
    focus: () => { calls.focuses++; },
    getAction: () => ({ isSupported: () => true, run() { calls.bodyMutations++; bodyText = bodyText.toUpperCase(); } }) };
  const entry = { buffer: model, metadata: { eol: 'LF', saving: false, readOnlyInEditor: false } };
  const platform = { async writeClipboardText(payload) { calls.clipboardWrites.push(payload); },
    async readClipboardText() { throw new Error('Readonly report must not read clipboard for paste'); } };
  const session = { activeId: 'body', disposed: false, restoring: false, fileRenamePending: null,
    entries: new Map([['body', entry]]), diskReads: new Set(), platform,
    close: async () => { calls.closeBody++; }, publish() {}, startEditing() {},
    prepareQuit: async () => { calls.prepareQuit++; return true; } };
  const target = { documentId: 'body', model, editor, role: 'primary' };
  const noop = () => {}, unhandled = async () => false;
  const codeCommands = evaluate(codeSource, {}, page);
  const editorCommands = evaluate(editorSource, {
    '../documents/formatOperations.js': { documentText }, './commandCatalog.js': commandCatalog,
    './textTransforms.js': { convertIndentation }, './languageCatalog.js': { monacoLanguageId: id => id },
    './runtime.js': { monaco: createMonacoBaseAPI() }, './models.js': { syncModelLanguage: noop },
    '../jsonFormatting/JSONFormatting.js': { isJSONFormattingModel: () => false, formatJSONEditorDocument: unhandled },
  }, page);
  const modules = {
    '../split/groupActions.js': groupActions,
    '../textActions/runTextTransform.js': textTransforms,
    '../markdownImages/plainTextImagePaste.js': plainTextImagePaste,
    '../toolbar/ToolbarVisibilityStore.js': toolbarVisibility,
    react: { useRef: initial => ({ current: initial }), useState: initial => [initial, noop] },
    '../../platform/desktop.js': { desktop: { destroy: async () => { calls.destroy++; } } },
    '../../i18n/zh-Hans.js': { t: key => key, errorMessage: error => error.code },
    '../documents/encodings.js': { encodingName: value => value },
    '../documents/diskActions.js': { handleDiskAction: unhandled },
    '../documents/historyOperations.js': { handleHistoryAction: unhandled },
    '../commands/paletteCatalog.js': { buildPaletteCommands: () => [] },
    '../editor/editorCommands.js': { async runEditorCommand(args) {
      calls.bodyCommands.push(args.id); return editorCommands.runEditorCommand(args);
    } },
    '../editor/clipboardOperations.js': { async runClipboardCommand(args) {
      if (!['cut', 'copy', 'paste'].includes(args.id)) return false;
      calls.bodyClipboard.push(args.id); return true;
    } },
    '../editor/textFieldClipboard.js': { async runTextFieldClipboardCommand(args) {
      calls.textFieldClipboard.push(args.id);
      return runTextFieldClipboardCommand({ ...args, target: page.activeElement });
    } },
    '../jsonExplorer/jsonExplorerClipboard.js': { runJSONExplorerClipboardCommand: args =>
      runJSONExplorerClipboardCommand({ ...args, root: page }) },
    '../jsonPreview/jsonPreviewCommands.js': { isJSONPreviewFocused: () => isJSONPreviewFocused(page) },
    '../markdownPreview/markdownPreviewClipboard.js': {
      markdownPreviewFocused: () => markdownClipboard.markdownPreviewFocused(page),
      runMarkdownPreviewClipboardCommand: args => markdownClipboard.runMarkdownPreviewClipboardCommand({ ...args, root: page }),
    },
    '../textDiff/sideBySideClipboard.js': { runSideBySideClipboardCommand: args =>
      runSideBySideClipboardCommand({ ...args, root: page }) },
    '../scripts/scriptDemoCommands.js': { runScriptDemoCommand },
    '../split/editorTarget.js': { isEditorTargetValid }, './actionTarget.js': targets,
    '../documents/formatOperations.js': { documentText }, '../editor/languageCatalog.js': { languageDisplayName: value => value },
    '../snippets/snippetInsertion.js': { snippetInsertion: noop },
    '../workspace/workspaceRecordActions.js': { handleWorkspaceRecordAction: unhandled },
    '../workspace/openWorkspaceDocument.js': { openWorkspaceDocument: unhandled },
    '../navigation/openQuickOpenItem.js': { openQuickOpenItem: unhandled },
    '../workspace/workspaceCreationActions.js': { handleWorkspaceCreationAction: unhandled },
    '../workspace/workspaceRenameActions.js': { handleWorkspaceRenameAction: unhandled },
    '../workspace/workspaceTrashActions.js': { handleWorkspaceTrashAction: unhandled },
    '../workspace/workspaceNodeUtilityActions.js': { handleWorkspaceNodeUtilityAction: unhandled },
    '../scripts/scriptCodeCommands.js': codeCommands, '../editor/commandCatalog.js': commandCatalog,
    './scriptComputationGuards.js': scriptComputationGuards,
    './workspaceExtensions.js': workspaceExtensions, '../export/exportActions.js': { isExportAction },
    '../../extensions.js': extensions,
    '../markdownEditing/markdownModalCommands.js': { handleMarkdownModalCommand: args => handleMarkdownModalCommand({ ...args, root: page }) },
    '../ai/aiActions.js': { handleAIAction: async () => false },
    '../documents/documentLocationActions.js': { handleDocumentLocationAction: async () => false },
  };
  const { useAppActions } = evaluate(hookSource, modules, page);
  const props = { session, activeId: 'body', dialog: null, appearance: { tabSize: 4 },
    show: async error => { calls.errors.push(error); }, decideClose: noop, update: noop, toggle: noop,
    split: { resolveTarget: () => target }, comparison: { comparison: null },
    annotations: { close: noop, store: { flushPersistence: noop } },
    search: { controller: { getSnapshot: () => ({ busy: false }), clearNotice: noop, closePanel: noop } },
    folderSearch: { store: { isResultsFocused: () => false, cancelNavigation: noop } },
    folderReplace: { store: { getSnapshot: () => ({ executing: false, open: false }) } },
    batchHistory: { store: { getSnapshot: () => ({ restoring: false, open: false }) } },
    scripts: { controller: { getSnapshot: () => ({ preview: null }) }, actions: {
      closePanel: () => { calls.closePanel++; }, closeReport: () => { calls.closeReport++; },
      closePreview: () => { calls.closePreview++; },
      closeSaveCopy: () => { calls.closeSaveCopy++; },
    } },
    ...overrides,
  };
  const hook = useAppActions(props);
  return { ...hook, calls, field, page, props, model, get bodyText() { return bodyText; } };
}
