import { useRef, useState } from 'react';
import { desktop } from '../../platform/desktop.js';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { encodingName } from '../documents/encodings.js';
import { handleDiskAction } from '../documents/diskActions.js';
import { handleHistoryAction } from '../documents/historyOperations.js';
import { buildPaletteCommands } from '../commands/paletteCatalog.js';
import { runEditorCommand } from '../editor/editorCommands.js';
import { runClipboardCommand } from '../editor/clipboardOperations.js';
import { runTextFieldClipboardCommand } from '../editor/textFieldClipboard.js';
import { runJSONExplorerClipboardCommand } from '../jsonExplorer/jsonExplorerClipboard.js';
import { isJSONPreviewFocused } from '../jsonPreview/jsonPreviewCommands.js';
import { markdownPreviewFocused, runMarkdownPreviewClipboardCommand } from '../markdownPreview/markdownPreviewClipboard.js';
import { runSideBySideClipboardCommand } from '../textDiff/sideBySideClipboard.js';
import { runScriptDemoCommand } from '../scripts/scriptDemoCommands.js';
import { isEditorTargetValid } from '../split/editorTarget.js';
import { capturedCommandTarget, resolveActionTarget, commandNeedsCapturedTarget } from './actionTarget.js';
import { documentText } from '../documents/formatOperations.js';
import { languageDisplayName } from '../editor/languageCatalog.js';
import { snippetInsertion } from '../snippets/snippetInsertion.js';
import { handleWorkspaceRecordAction } from '../workspace/workspaceRecordActions.js';
import { openWorkspaceDocument } from '../workspace/openWorkspaceDocument.js';
import { openQuickOpenItem } from '../navigation/openQuickOpenItem.js';
import { handleWorkspaceCreationAction } from '../workspace/workspaceCreationActions.js';
import { handleWorkspaceRenameAction } from '../workspace/workspaceRenameActions.js';
import { handleWorkspaceTrashAction } from '../workspace/workspaceTrashActions.js';
import { handleWorkspaceNodeUtilityAction } from '../workspace/workspaceNodeUtilityActions.js';
import { runScriptCodeCommand, isScriptCodeFocused, isScriptReportFocused, scriptCloseSurface } from '../scripts/scriptCodeCommands.js';
import { editorCommands } from '../editor/commandCatalog.js';
import { isScriptComputationAction, scriptComputationFileBlocked } from './scriptComputationGuards.js';
import { extensionFileOperation, handleExtensionAction, handleExtensionCommand } from './workspaceExtensions.js';
import { isExportAction } from '../export/exportActions.js';
import { handleMarkdownModalCommand } from '../markdownEditing/markdownModalCommands.js';
import { handleAIAction } from '../ai/aiActions.js';
import { handleDocumentLocationAction } from '../documents/documentLocationActions.js';
import { handleGroupAction } from '../split/groupActions.js';
import { runTextTransform } from '../textActions/runTextTransform.js';
import { pastePlainTextImage } from '../markdownImages/plainTextImagePaste.js';
import { toolbarVisibilityStore } from '../toolbar/ToolbarVisibilityStore.js';

export function useAppActions({ session, activeId, dialog, show, decideClose, appearance, update, toggle, split, comparison, workspaceComparison, workspaceFiles, shortcut, focus, annotations, search, folderSearch, folderReplace, batchHistory, workspace, scripts, jsonPreview, extensions = [], markdownEditing, markdownInspection, markdownImages, exportActions, ai, macImport, notify = () => {}, getExternalBusy = () => false }) {
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const current = useRef(null);
  const quickOpenGeneration = useRef(0);
  const latestDialog = useRef(dialog);
  latestDialog.current = dialog;
  const reportError = (error) => show({ type: 'error', message: errorMessage(error) });
  const action = async (id, explicitId, options = {}) => {
    if (options.editorRole) split.onFocus(options.editorRole);
    const invocationTarget = options.capturedTarget ?? (commandNeedsCapturedTarget(id)
      ? resolveActionTarget(session, split, id, explicitId) : null);
    const projection = invocationTarget?.editor?.documentProjection;
    if (projection?.active() && (projection.handleAction(id) || editorCommands.some(command => command.id === id)
      || ['find','replace','line-ending','redecode','save-encoding'].includes(id) || id.startsWith('text-'))) return;
    try { if (await handleMarkdownModalCommand({ id, editing: markdownEditing, inspection: markdownInspection, platform: session.platform })) return; }
    catch (error) { await reportError(error); return; }
    try { if (await handleExtensionAction(extensions, id)) return; }
    catch (error) { await reportError(error); return; }
    if (id === 'open-script' || id === 'scripts' && scripts?.windowHost) {
      try {
        annotations.close(); focus.select('normal');
        if (id === 'scripts' && scripts.windowHost.getSnapshot().active) await scripts.windowHost.requestClose();
        else { scripts.actions.openPanel(); await scripts.windowHost?.open(); }
      } catch (error) { await reportError(error); }
      return;
    }
    if (scripts?.shareController?.protected()) return;
    if (scripts?.demo?.controller.protected()) {
      await runScriptDemoCommand({ id, demo: scripts.demo, platform: session.platform, root: document }); return;
    }
    scripts?.demo?.controller.clearNotice();
    const pinnedRun = scripts?.pinnedController?.getSnapshot() ?? scripts?.pinnedRun;
    if (pinnedRun?.open) {
      if (id === 'close') scripts.actions.closePinnedRun();
      return;
    }
    const scriptPackage = scripts?.packageController?.getSnapshot() ?? scripts?.packages;
    if (scriptPackage?.open || scriptPackage?.busy) {
      if (id === 'close') { if (!scriptPackage.busy) scripts.actions.closePackage(); return; }
      const field = document.activeElement;
      if (!scriptPackage.open || !field?.closest('.script-package-import-dialog')) return;
      if (id === 'copy') {
        try { await runTextFieldClipboardCommand({ id, platform: session.platform }); }
        catch (error) { await reportError(error); }
      } else if (id === 'select-all' && ['INPUT', 'TEXTAREA'].includes(field.tagName)) field.select();
      return;
    }
    if (getExternalBusy()) return;
    if (scripts?.saveCopy?.open) {
      if (id === 'close') { if (!scripts.saveCopy.saving) scripts.actions.closeSaveCopy(); return; }
      const field = document.activeElement;
      if (!field?.closest('.script-save-copy-dialog')) return;
      if (['cut', 'copy', 'paste'].includes(id)) {
        try { await runTextFieldClipboardCommand({ id, platform: session.platform }); }
        catch (error) { await reportError(error); }
      } else if (id === 'select-all' && ['INPUT', 'TEXTAREA'].includes(field.tagName)) field.select();
      return;
    }
    try { if (await runScriptCodeCommand(id)) return; }
    catch (error) { await reportError(error); return; }
    if (isScriptCodeFocused() && editorCommands.some(command => command.id === id)) return;
    if (isScriptReportFocused()) {
      if (['cut', 'copy', 'paste'].includes(id)) {
        try { await runTextFieldClipboardCommand({ id, platform: session.platform }); }
        catch (error) { await reportError(error); }
        return;
      }
      if (editorCommands.some(command => command.id === id) || ['find', 'replace'].includes(id)) return;
    }
    if (scripts?.controller.getSnapshot().preview) {
      if (id === 'close') scripts.actions.closePreview();
      if (id === 'copy') {
        try { await runSideBySideClipboardCommand({ id, platform: session.platform }); }
        catch (error) { await reportError(error); }
      }
      return;
    }
    if (id === 'close') {
      const surface = scriptCloseSurface();
      if (surface) { scripts.actions[surface === 'panel' ? 'closePanel' : 'closeReport'](); return; }
    }
    const replacePreview = folderReplace?.store.getSnapshot();
    // Read the store synchronously: React may not yet have rendered the protected editor.
    const scriptComputation = isScriptComputationAction(id)
      && !scriptComputationFileBlocked({ session, folderReplace, batchHistory, extensions });
    if ((replacePreview?.executing || extensionFileOperation(extensions) || session.fileRenamePending || batchHistory?.store.getSnapshot().restoring)
      && !scriptComputation) {
      if (id === 'save' || id === 'save-as') {
        const target = invocationTarget ?? resolveActionTarget(session, split, id, explicitId);
        try { await session.save(target.documentId, { saveAs: id === 'save-as' }); }
        catch (error) { await reportError(error); }
      }
      return;
    }
    const history = batchHistory?.store.getSnapshot();
    if (id === 'close' && history?.open) { batchHistory.store.closeDetails(); return; }
    if (history?.open) {
      if (id === 'copy') {
        try { await runSideBySideClipboardCommand({ id, platform: session.platform })
          || await runTextFieldClipboardCommand({ id, platform: session.platform }); }
        catch (error) { await reportError(error); }
      }
      return;
    }
    if (operation.current || search?.controller.getSnapshot().busy || session.restoring) return;
    if (id === 'close' && replacePreview?.open && !replacePreview.temporarilyHidden) { folderReplace.store.closePreview(); return; }
    if (id === 'close' && folderSearch?.store.isResultsFocused()) { folderSearch.store.closeResults(); return; }
    const clipboard = ['cut', 'copy', 'paste'].includes(id);
    if (operation.current || search?.controller.getSnapshot().busy || (dialog && !clipboard) || session.restoring) return;
    if (!['find', 'replace'].includes(id)) search?.controller.clearNotice();
    if (['scripts', 'script-selection', 'script-list', 'quick-open', 'workspace-locator', 'bookmarks', 'line-markers', 'settings', 'about', 'snippets-settings',
      'commands', 'keyboard-shortcuts', 'file-info', 'history', 'compare-secondary', 'compare-tab', 'compare-saved', 'compare-disk', 'compare-clipboard'].includes(id)) search?.controller.closePanel();
    // A newer file, split, or comparison action owns the visible document.
    // An earlier recent-file read must not close that view when it arrives.
    if (['quick-open', 'activate-tab', 'navigate-back', 'navigate-forward', 'new', 'open', 'open-recent', 'recent',
      'reopen', 'close', 'close-tabs', 'quit', 'workspace-file', 'workspace-locator',
      'split-open', 'split-close', 'split-swap', 'compare-secondary', 'compare-tab', 'compare-saved',
      'compare-clipboard', 'compare-disk', 'compare-close', 'compare-mode',
      'workspace-compare-mark', 'workspace-compare', 'workspace-create-file', 'workspace-duplicate-file', 'workspace-rename', 'workspace-trash',
      'open-folder', 'close-workspace', 'open-saved-workspace'].includes(id)) {
      quickOpenGeneration.current++; folderSearch?.store.cancelNavigation();
    }
    const blocking = ['open', 'open-recent', 'recent', 'clear-recent', 'reopen', 'close', 'close-tabs', 'quit', 'redecode', 'save-encoding',
      'reload-disk', 'compare-disk', 'compare-saved', 'compare-clipboard', 'history',
      'open-folder', 'close-workspace', 'refresh-workspace', 'workspace-file', 'workspace-locator', 'reveal-workspace-document',
      'open-saved-workspace', 'workspace-records', 'toggle-workspace-favorite', 'clear-recent-workspaces',
      'workspace-create-file', 'workspace-duplicate-file', 'workspace-rename', 'workspace-trash',
      'workspace-show-node', 'workspace-copy-path', 'workspace-copy-name', 'workspace-collapse-directory', 'workspace-file-group',
      'reveal-document', 'copy-document-path'].includes(id) || isExportAction(id);
    const locking = blocking || clipboard;
    if (locking) operation.current = true;
    if (blocking) setBusy(true);
    try {
      if (clipboard && await runTextFieldClipboardCommand({ id, platform: session.platform })) return;
      if (clipboard && await runMarkdownPreviewClipboardCommand({ id, platform: session.platform })) return;
      if (clipboard && await runJSONExplorerClipboardCommand({ id, platform: session.platform })) return;
      if ((isJSONPreviewFocused() || markdownPreviewFocused()) && (clipboard || editorCommands.some(command => command.id === id)
        || ['find', 'replace', 'insert-snippet'].includes(id))) return;
      if (dialog) return;
      if (comparison.comparison && await comparison.handleCommand?.(id, { ...options, capturedTarget: invocationTarget })) return;
      if (id === 'toolbar-compact') { toolbarVisibilityStore().toggleCompact(); return; }
      if (await handleGroupAction({ id, explicitId, options, session, split, comparison, workspace, show, notify })) return;
      if (id === 'preview' || id === 'preview-close') {
        if (id === 'preview' && split.layout && split.layout !== 'single') {
          notify('app.preview_unavailable_in_editor_groups', {}, 'info'); return;
        }
        if (comparison.comparison || !jsonPreview) return;
        if (options.capturedTarget && (options.capturedTarget.documentId !== session.activeId
          || !isEditorTargetValid(session, options.capturedTarget))) return;
        focus.select('normal');
        if (id === 'preview-close') jsonPreview.controller.close();
        else {
          const previous = session.activeId;
          if (jsonPreview.controller.toggle(explicitId) && previous !== session.activeId) split.focus('primary');
        }
        return;
      }
      // Display modes also work in an empty workspace and do not need a
      // captured document/editor target from the command palette.
      if (['normal-mode', 'zen-mode', 'minimal-mode'].includes(id)) {
        focus.select(id.replace('-mode', '')); return;
      }
      if (id === 'workspace-search' || id === 'workspace-search-folder') {
        annotations.close(); search.controller.closePanel();
        focus.select('normal'); update({ sidebar: true });
        if (id === 'workspace-search-folder') folderSearch.store.searchInFolder(options.directoryId);
        else if (!folderSearch.store.requestFocus()) await folderSearch.store.chooseFolder();
        return;
      }
      if (id === 'snippets-settings') { await show({ type: 'settings', initialTab: 'snippets', platform: session.platform }); return; }
      if (id === 'import-mac-data') { void macImport?.open(); return; }
      if (await handleAIAction({ id, ai, show, platform: session.platform, target: invocationTarget })) return;
      if (await handleExtensionCommand(extensions, id, { target: invocationTarget })) return;
      if (options.editorRole) split.onFocus(options.editorRole);
      const target = invocationTarget ?? resolveActionTarget(session, split, id, explicitId);
      if (options.capturedTarget && commandNeedsCapturedTarget(id) && !isEditorTargetValid(session, target)) throw { code: 'missingDocument' };
      const { documentId, editor } = target;
      if (await exportActions?.handle(id, documentId)) return;
      if (await handleDocumentLocationAction({ id, documentId, session, notify })) return;
      if (id === 'scripts') { annotations.close(); focus.select('normal'); scripts.actions.openPanel(); return; }
      if (/^script-slot-[1-9]$/.test(id)) {
        if (!comparison.comparison && isEditorTargetValid(session, target)) await scripts.actions.runShortcut(Number(id.at(-1)));
        return;
      }
      if (id.startsWith('script-menu:')) {
        if (!comparison.comparison && isEditorTargetValid(session, target)) await scripts.actions.runPinnedMenu(id);
        return;
      }
      if (id === 'script-selection') {
        if (!comparison.comparison && isEditorTargetValid(session, target)) await scripts.actions.runSelection(target);
        return;
      }
      if (id === 'find' || id === 'replace') {
        if (!comparison.comparison && isEditorTargetValid(session, target)) {
          annotations.close(); search.controller.openSearch();
        }
        return;
      }
      const annotationAction = ['bookmarks', 'line-markers', 'toggle-bookmark', 'next-bookmark', 'previous-bookmark',
        'clear-bookmarks', 'set-line-marker', 'remove-line-marker'].includes(id);
      if (annotationAction) {
        if (!comparison.comparison) await annotations.handleAction(id, target, options);
        return;
      }
      // The immutable comparison has its own copy handler. Hidden document editors
      // must never receive its copy, cut, paste, or editing commands.
      if ((clipboard || id === 'insert-snippet') && comparison.comparison) return;
      if (id === 'insert-snippet') { snippetInsertion({ session, target, content: options.content }); return; }
      // The original offers a real clipboard image to the Markdown image editor first.
      if (id === 'paste' && editor && await pastePlainTextImage({ session, target, show, notify,
        setLanguage: language => runEditorCommand({ id: 'language', session, documentId, editor, options: { language }, appearance, update }),
        insertImage: args => markdownImages?.controller.pasteImage(args),
        onConverted: id => { if ((!split.layout || split.layout === 'single') && id === session.activeId) jsonPreview.controller.open?.(id); } })) return;
      if (id === 'paste' && editor && await markdownImages?.controller.pasteImage({ editor })) return;
      if (id.startsWith('text-transform:')) {
        if (!isEditorTargetValid(session, target) || session.saves.has(documentId) || session.diskReads.has(documentId)) throw { code: 'documentBusy' };
        await runTextTransform({ id, editor, platform: session.platform, notify }); return;
      }
      if (await runClipboardCommand({ id, session, documentId, editor,
        isColumnSelectionMode: editor?.isColumnSelectionMode?.() ?? appearance.columnSelection })) return;
      if (await runEditorCommand({ id, session, documentId, editor, options, appearance, update })) return true;
      if (await handleWorkspaceRecordAction({ id, options, workspace, show, update,
        beforeChange: async () => {
          await annotations.store.flushPersistence({ beforeRelease: true });
          workspaceComparison.controller.clear();
        } })) return;
      if (await handleWorkspaceCreationAction({ id, options, workspaceFiles, comparison, split, show })) return;
      if (await handleWorkspaceRenameAction({ id, options, workspaceFiles })) return;
      if (await handleWorkspaceNodeUtilityAction({ id, options, workspaceFiles })) return;
      if (await handleWorkspaceTrashAction({ id, options, workspaceFiles,
        flushBeforeRelease: () => annotations.store.flushPersistence({ beforeRelease: true }) })) return;
      switch (id) {
        case 'quick-open': {
          const generation = quickOpenGeneration.current;
          annotations.close();
          const item = await show({ type: 'quick-open', session });
          const isCancelled = () => generation !== quickOpenGeneration.current || session.disposed
            || !!(latestDialog.current && latestDialog.current.type !== 'quick-open');
          if (item === 'cancel' || isCancelled()) break;
          try {
            const result = await openQuickOpenItem({ session, item, isCancelled,
              onOpened: () => { comparison.close(); split.focus('primary'); } });
            if (!isCancelled() && result?.errors.length) await show({ type: 'error', message: result.errors.map(errorMessage).join('\n\n') });
          } catch (error) { if (!isCancelled()) await reportError(error); }
          break;
        }
        case 'activate-tab':
          if (session.entries.has(explicitId)) { comparison.close(); session.activate(explicitId); split.focus('primary'); }
          break;
        case 'navigate-back': case 'navigate-forward':
          if (id === 'navigate-back' ? session.navigateBack() : session.navigateForward()) {
            comparison.close(); split.focus('primary');
          }
          break;
        case 'open-folder':
          await annotations.store.flushPersistence({ beforeRelease: true });
          try { if (await workspace.pick()) update({ sidebar: true }); }
          catch (error) { workspaceComparison.controller.clear(); throw error; }
          break;
        case 'close-workspace':
          await annotations.store.flushPersistence({ beforeRelease: true });
          await workspace.close(); break;
        case 'refresh-workspace': await Promise.all([workspace.refresh(), workspace.refreshIndex()]); break;
        case 'workspace-compare-mark': workspaceFiles.clearStatus(); workspaceComparison.mark(options.nodeId); break;
        case 'workspace-compare':
          annotations.close();
          try { await workspaceComparison.open(options.nodeId); }
          catch (error) { await show({ type: 'error', message: t('app.compare_read_failed_placeholder', { detail: errorMessage(error) }) }); }
          break;
        case 'workspace-locator':
          if (!workspace.capture()) throw { code: 'workspaceMissing' };
          annotations.close();
          await show({ type: 'workspace-locator', workspace, session,
            onOpened: () => { comparison.close(); split.focus('primary'); } });
          break;
        case 'reveal-workspace-document':
          if (await workspace.revealDocument(documentId, { session })) update({ sidebar: true });
          break;
        case 'workspace-file': {
          const { errors, opened } = await openWorkspaceDocument({ session, workspace, nodeId: options.nodeId });
          if (opened) { comparison.close(); split.focus('primary'); }
          if (errors.length) await show({ type: 'error', message: errors.map(errorMessage).join('\n\n') });
          break;
        }
        case 'new': comparison.close(); await session.newDocumentWithCapacity(); split.focus('primary'); break;
        case 'open': {
          const { errors, opened } = await session.open();
          if (opened) { comparison.close(); split.focus('primary'); }
          if (errors.length) await show({ type: 'error', message: errors.map(errorMessage).join('\n\n') });
          break;
        }
        case 'save': await session.save(documentId); break;
        case 'save-as': await session.save(documentId, { saveAs: true }); break;
        case 'split-open': comparison.close(); split.open(explicitId ?? documentId); break;
        case 'split-close': comparison.close(); split.close(); break;
        case 'split-swap': comparison.close(); split.swap(); break;
        case 'compare-secondary': comparison.open(session.activeId, split.secondaryId); break;
        case 'compare-tab': comparison.open(session.activeId, explicitId); break;
        case 'compare-saved': await comparison.openSaved(documentId); break;
        case 'compare-clipboard': await comparison.openClipboard(documentId); break;
        case 'compare-mode': comparison.toggleMode(); break;
        case 'compare-close': comparison.close(); split.focus(); break;
        case 'close': await session.close(documentId, decideClose, () => annotations.store.flushPersistence({ beforeRelease: true })); break;
        case 'pin': session.togglePin(documentId); break;
        case 'close-tabs': await session.closeTabs({ scope: options.scope, anchorId: documentId },
          (documents) => show({ type: 'close-batch', documents }), () => annotations.store.flushPersistence({ beforeRelease: true })); break;
        case 'reopen': await session.reopenClosed(); comparison.close(); split.focus('primary'); break;
        case 'open-recent': await session.openRecent(options.recentId); comparison.close(); split.focus('primary'); break;
        case 'clear-recent': await session.clearRecent(); break;
        case 'recent': {
          await session.refreshRecent();
          const selected = await show({ type: 'recent', recent: session.recent, warning: session.recentWarning });
          if (selected === 'clear') await session.clearRecent();
          else if (selected !== 'cancel') { await session.openRecent(selected); comparison.close(); split.focus('primary'); }
          break;
        }
        case 'quit':
          if (scripts?.windowHost) await scripts.windowHost.prepareQuit();
          if (scripts?.actions.flushLibrary && !await scripts.actions.flushLibrary()) throw { code: 'scriptLibraryWrite' };
          if (await session.prepareQuit((documents) => show({ type: 'quit', documents,
          recoveryFailed: !session.recoveryReady || !!session.persistenceWarning }), async () => {
          await annotations.store.flushPersistence({ beforeRelease: true, beforeQuit: true }); await session.flushRecovery();
        })) {
          // A body-save prompt can keep the script window open long enough for
          // new typing. Confirm its final edits again immediately before exit.
          if (scripts?.windowHost) {
            await scripts.windowHost.prepareQuit();
            if (scripts.actions.flushLibrary && !await scripts.actions.flushLibrary()) throw { code: 'scriptLibraryWrite' };
          }
          await desktop.destroy();
        } break;
        case 'line-ending': session.convertLineEnding(documentId, options.ending); break;
        case 'reload-disk': case 'compare-disk': case 'ignore-disk': await handleDiskAction(session, id, documentId, show); break;
        case 'history': await handleHistoryAction(session, documentId, show); break;
        case 'file-info': {
          const entry = session.entries.get(session.activeId);
          if (entry) await show({ type: 'file-info', document: { ...entry.metadata, text: documentText(entry),
            language: languageDisplayName(entry.buffer.requestedLanguage ?? entry.buffer.getLanguageId()) } });
          break;
        }
        case 'redecode': case 'save-encoding': {
          const document = session.getSnapshot().documents.find((item) => item.id === documentId);
          if (!document) break;
          if (id === 'redecode' && (!document.path || document.dirty)) throw { code: document.path ? 'unsavedRedecode' : 'fileRequired' };
          const approved = await show({ type: 'confirm', title: t(`app.${id === 'redecode' ? 'redecode_encoding' : 'save_encoding'}`),
            message: t(id === 'redecode' ? 'app.redecode_confirmation' : document.path ? 'app.encoding_save_confirmation' : 'app.encoding_future_confirmation',
              { name: document.name, encoding: encodingName(options.encoding) }) });
          if (approved === 'ok') {
            if (id === 'redecode') await session.redecode(documentId, options.encoding);
            else await session.saveEncoding(documentId, options.encoding);
          }
          break;
        }
        case 'sidebar': toggle('sidebar'); break;
        case 'minimap': toggle('minimap'); break;
        case 'column-selection': toggle('columnSelection'); break;
        case 'font-size': update({ fontSize: options.size }); break;
        case 'font-increase': update({ fontSize: appearance.fontSize + 1 }); break;
        case 'font-decrease': update({ fontSize: appearance.fontSize - 1 }); break;
        case 'font-reset': update({ fontSize: 14 }); break;
        case 'theme': update({ theme: appearance.theme === 'dark' ? 'light' : 'dark' }); break;
        case 'keyboard-shortcuts': case 'settings': case 'about': await show({ type: id, platform: session.platform }); break;
        case 'commands': {
          const primaryTarget = split.resolveTarget(session.activeId);
          const getCommands = () => buildPaletteCommands({ session, split, target, comparison: comparison.comparison, shortcut, workspace });
          const selected = await show({ type: 'commands', getCommands });
          if (selected !== 'cancel') {
            const capturedTarget = capturedCommandTarget(selected, primaryTarget, target);
            setTimeout(() => current.current(selected, selected === 'preview' ? primaryTarget.documentId : capturedTarget.documentId,
              { capturedTarget: selected === 'preview' ? primaryTarget : capturedTarget }), 0);
          }
          break;
        }
      }
    } catch (error) { await reportError(error); }
    finally { if (locking) operation.current = false; if (blocking) setBusy(false); }
  };
  current.current = action;
  return { action, busy, isBusy: () => operation.current, reportError, cancelPendingNavigation: () => { quickOpenGeneration.current++; } };
}
