import { useLayoutEffect, useRef } from 'react';
import { monaco } from './runtime.js';
import { syncModelLanguage } from './models.js';
import { isLargeModel, performanceOptions } from './performance.js';
import { installEditorShortcuts } from './editorShortcuts.js';
import { installEditorClipboard } from './editorClipboard.js';
import { installEditorSelectionMenu } from './editorSelectionMenu.js';
import { installEditorSearchMenu } from '../search/editorSearchMenu.js';
import { installEditorScriptMenu } from '../scripts/editorScriptMenu.js';
import { installEditorAIMenu } from '../ai/editorAIMenu.js';
import { installColumnSelection } from './columnSelection.js';
import { t } from '../../i18n/zh-Hans.js';
import { contributions } from '../../extensions.js';
import { editorPreferenceOptions } from './editorPreferences.js';
import { getDocumentStatistics, getSelectionStatistics, invalidateDocumentStatistics } from './statistics.js';
import { useEditorTheme } from '../themes/EditorThemeContext.jsx';
import { attachLogLevelDecorations } from './logs/logLevelDecorations.js';
import './logs/logLevels.css';
import { installFullwidthHighlight } from './fullwidthHighlight.js';
import './fullwidthHighlight.css';
import { installAnnotations } from '../annotations/installAnnotations.js';
import { bindEditorDocument, registerEditorInstance, rememberEditorView } from './editorLifecycle.js';
import { installTextTransformMenu } from '../textActions/textTransformMenu.js';

export function MonacoEditor({ model, name, ending, revision, theme, themePackId, minimap, columnSelection,
  editorPreferences, annotationStore, documentId, onAnnotationMenu,
  tabSize = 4, wordWrap = false, readOnly = false, focusOnModelChange = true,
  onReady, onStatistics, onEditorAction, onFocus }) {
  useEditorTheme(monaco, themePackId, theme);
  const host = useRef(null);
  const editor = useRef(null);
  const views = useRef(new Map());
  const refreshStatistics = useRef(null);
  const callbacks = useRef({});
  callbacks.current = { onReady, onStatistics, onEditorAction, onFocus, onAnnotationMenu, documentId };
  const preferences = useRef({});
  preferences.current = { ...editorPreferences, name, minimap, columnSelection, tabSize, wordWrap };
  const updatePerformance = useRef(null);
  const fullwidth = useRef(null);
  const documentTools = useRef([]);

  useLayoutEffect(() => {
    const instance = monaco.editor.create(host.current, {
      model: null, automaticLayout: true, ...editorPreferenceOptions(preferences.current),
      padding: { top: 12, bottom: 12 },
      minimap: { enabled: false }, tabSize: 4, insertSpaces: true,
      smoothScrolling: false,
      // Use the textarea input path shared by the Windows, Linux and macOS webviews.
      editContext: false,
      emptySelectionClipboard: false, copyWithSyntaxHighlighting: false,
      fixedOverflowWidgets: true, accessibilitySupport: 'auto',
      readOnly, domReadOnly: readOnly,
    });
    editor.current = instance;
    const highlight = installFullwidthHighlight(instance, () => preferences.current);
    fullwidth.current = highlight;
    const context = { editor: instance, host: host.current, getFileName: () => preferences.current.name,
      getDocumentID: () => callbacks.current.documentId };
    const tools = [attachLogLevelDecorations(context), ...contributions('editorDocumentTools').map(install => install(context))];
    documentTools.current = tools;
    const remember = (current) => {
      if (editor.current === instance) rememberEditorView(instance, current, views.current);
    };
    instance.forgetDocumentView = (current) => {
      if (current?.uri) views.current.delete(current.uri.toString());
    };
    // DocumentSession calls this before disposing a shared document model.
    instance.detachDocument = (current, { forget = false } = {}) => {
      const matches = instance.getModel() === current;
      if (matches) { remember(current); instance.setModel(null); }
      if (forget) instance.forgetDocumentView(current);
      return matches;
    };
    const columnMode = installColumnSelection(instance, host.current, () => preferences.current.columnSelection);
    let lastOptions = '';
    const performance = () => {
      const current = instance.getModel();
      if (!current || current.isDisposed()) return;
      syncModelLanguage(current, preferences.current.name);
      const options = { ...editorPreferenceOptions(preferences.current),
        ...performanceOptions(isLargeModel(current), preferences.current), ...columnMode.options(), ...(current.streamed ? { minimap: { enabled: false } } : {}) };
      const signature = JSON.stringify(options);
      if (signature !== lastOptions) { lastOptions = signature; instance.updateOptions(options); }
    };
    updatePerformance.current = performance;
    const statistics = () => {
      const current = instance.getModel();
      if (!current || current.isDisposed()) return;
      const position = instance.getPosition() ?? { lineNumber: 1, column: 1 };
      const selection = instance.getSelection();
      const documentStatistics = getDocumentStatistics(current);
      callbacks.current.onStatistics?.({
        line: position.lineNumber, column: position.column,
        lines: current.getLineCount(), documentStatistics, characters: documentStatistics.characters,
        ...getSelectionStatistics(current, selection),
        eol: current.getEOL() === '\r\n' ? 'CRLF' : 'LF',
        language: current.getLanguageId(),
        requestedLanguage: current.requestedLanguage, preferredLanguage: current.preferredLanguage ?? null,
        tabSize: current.getOptions().tabSize,
        large: isLargeModel(current),
      });
    };
    refreshStatistics.current = statistics;
    // Preferences can change while the effective language stays the same.
    instance.refreshDocumentStatistics = statistics;
    const cursor = instance.onDidChangeCursorPosition(statistics);
    const selection = instance.onDidChangeCursorSelection(statistics);
    const content = instance.onDidChangeModelContent(() => { performance(); statistics(); });
    const changedModel = instance.onDidChangeModel(() => { performance(); statistics(); });
    const language = instance.onDidChangeModelLanguage(statistics);
    const options = instance.onDidChangeModelOptions(statistics);
    const focus = instance.onDidFocusEditorText(() => { callbacks.current.onFocus?.(instance); statistics(); });
    const removeShortcuts = installEditorShortcuts(instance, (id) => callbacks.current.onEditorAction?.(id));
    const removeClipboard = installEditorClipboard(instance, host.current, (id) => callbacks.current.onEditorAction?.(id));
    const removeSelectionMenu = installEditorSelectionMenu(instance);
    const removeSearchMenu = installEditorSearchMenu(instance, (id) => callbacks.current.onEditorAction?.(id));
    const removeScriptMenu = installEditorScriptMenu(instance, (id) => callbacks.current.onEditorAction?.(id));
    const removeAIMenu = installEditorAIMenu(instance, (id) => callbacks.current.onEditorAction?.(id));
    const removeTransforms = installTextTransformMenu(instance, id => callbacks.current.onEditorAction?.(id));
    // Extensions add context menu items through `editorMenus: [(editor, onAction) => remove]`.
    const removeExtensionMenus = contributions('editorMenus').map(install => install(instance, (id) => callbacks.current.onEditorAction?.(id)));
    return () => {
      cursor.dispose(); selection.dispose(); content.dispose(); changedModel.dispose(); language.dispose(); options.dispose(); removeShortcuts();
      focus.dispose(); removeClipboard(); removeSelectionMenu(); removeSearchMenu(); removeScriptMenu(); removeAIMenu(); removeTransforms(); removeExtensionMenus.forEach(remove => remove()); columnMode.dispose();
      highlight.dispose();
      tools.forEach(tool => tool.dispose());
      documentTools.current = [];
      if (fullwidth.current === highlight) fullwidth.current = null;
      instance.detachDocument(instance.getModel());
      if (editor.current === instance) editor.current = null;
      if (updatePerformance.current === performance) updatePerformance.current = null;
      if (refreshStatistics.current === statistics) refreshStatistics.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    bindEditorDocument(editor.current, model, views.current, focusOnModelChange);
  }, [model]);

  // Register after installing the model. A callback change reattaches a live
  // editor without recreating its model or treating a disk reload as mount.
  useLayoutEffect(() => registerEditorInstance(editor.current, onReady), [onReady]);

  useLayoutEffect(() => {
    const instance = editor.current;
    return annotationStore ? installAnnotations(instance, annotationStore,
      () => callbacks.current.documentId, { onOpenMenu: (target) => callbacks.current.onAnnotationMenu?.(target) }) : undefined;
  }, [annotationStore]);

  // Dispose after all instance-bound layout-effect cleanups, including gutter
  // listeners that restore editor options. Models are never disposed here.
  useLayoutEffect(() => {
    const instance = editor.current;
    return () => instance.dispose();
  }, []);

  useLayoutEffect(() => {
    editor.current?.updateOptions({ readOnly, domReadOnly: readOnly });
  }, [readOnly]);

  // Disk reload finalizes the original mixed endings after Monaco's content event.
  useLayoutEffect(() => {
    invalidateDocumentStatistics(model, revision);
    updatePerformance.current?.(); refreshStatistics.current?.();
  }, [model, ending, revision]);

  useLayoutEffect(() => {
    if (model) {
      model.updateOptions({ tabSize, indentSize: tabSize, insertSpaces: model.getLanguageId() !== 'makefile' });
      updatePerformance.current?.();
      refreshStatistics.current?.();
    }
    fullwidth.current?.refresh();
    documentTools.current.forEach(tool => tool.refreshFileName());
  }, [model, name, tabSize, wordWrap, minimap, columnSelection, editorPreferences]);

  return <div className="editor-host" ref={host} aria-label={t('app.text_editor')} />;
}
