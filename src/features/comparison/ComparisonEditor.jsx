import { useEffect, useRef, useState } from 'react';
import { monaco } from '../editor/runtime.js';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { desktop } from '../../platform/desktop.js';
import { installComparisonClipboard } from './comparisonClipboard.js';
import { StandaloneServices } from 'monaco-editor/esm/vs/editor/standalone/browser/standaloneServices.js';
import { IInstantiationService } from 'monaco-editor/esm/vs/platform/instantiation/common/instantiation.js';
import { WorkbenchHoverDelegate } from 'monaco-editor/esm/vs/platform/hover/browser/hover.js';
import { restoreStandaloneHoverFactory } from './comparisonLifecycle.js';
import { useEditorTheme } from '../themes/EditorThemeContext.jsx';

export function ComparisonEditor({ original, modified, name, theme, themePackId, originalLabel = t('app.disk_content'),
  modifiedLabel = t('app.current_content'), mode = 'side-by-side', clipboardPlatform = desktop, onReady, managedClipboard = false, models }) {
  const editorTheme = useEditorTheme(monaco, themePackId, theme);
  const host = useRef(null);
  const instance = useRef(null);
  const removeClipboard = useRef(null);
  const latest = useRef(null);
  latest.current = { editorTheme, theme, themePackId, originalLabel, modifiedLabel, mode, onReady, models };
  const [copyError, setCopyError] = useState(null);
  useEffect(() => {
    setCopyError(null);
    const initial = latest.current;
    const id = crypto.randomUUID();
    const left = initial.models?.original ?? monaco.editor.createModel(original, 'plaintext', monaco.Uri.parse(`inmemory://comparisons/${id}/original`));
    const right = initial.models?.modified ?? monaco.editor.createModel(modified, 'plaintext', monaco.Uri.parse(`inmemory://comparisons/${id}/modified`));
    const editor = monaco.editor.createDiffEditor(host.current, {
      theme: initial.editorTheme, automaticLayout: true, readOnly: true, domReadOnly: true, originalEditable: false,
      renderSideBySide: initial.mode !== 'inline', useInlineViewWhenSpaceIsLimited: false, ignoreTrimWhitespace: false,
      renderMarginRevertIcon: false,
      minimap: { enabled: false },
      fontSize: 14, fontFamily: 'Menlo, Consolas, "Noto Sans Mono", monospace',
      scrollBeyondLastLine: false, renderValidationDecorations: 'off', editContext: false,
      emptySelectionClipboard: false, copyWithSyntaxHighlighting: false,
      originalAriaLabel: initial.originalLabel, modifiedAriaLabel: initial.modifiedLabel,
    });
    const standaloneInstantiation = StandaloneServices.get(IInstantiationService);
    restoreStandaloneHoverFactory(standaloneInstantiation, WorkbenchHoverDelegate);
    editor.setModel({ original: left, modified: right });
    editor.getOriginalEditor().updateOptions({ ariaLabel: initial.originalLabel, readOnly: true, domReadOnly: true });
    editor.getModifiedEditor().updateOptions({ ariaLabel: initial.modifiedLabel, readOnly: true, domReadOnly: true });
    instance.current = editor;
    const detach = initial.onReady?.(editor, { original: left, modified: right });
    return () => {
      detach?.();
      removeClipboard.current?.(); removeClipboard.current = null;
      instance.current = null;
      try { editor.dispose(); }
      finally {
        restoreStandaloneHoverFactory(standaloneInstantiation, WorkbenchHoverDelegate);
        if (!initial.models?.original) left.dispose();
        if (!initial.models?.modified) right.dispose();
      }
    };
  }, [original, modified, name]);
  useEffect(() => {
    const editor = instance.current;
    if (!editor) return;
    const view = editor.saveViewState();
    editor.updateOptions({ renderSideBySide: mode !== 'inline' });
    if (view) editor.restoreViewState(view);
  }, [mode]);
  useEffect(() => {
    const editor = instance.current;
    if (!editor) return;
    editor.updateOptions({ originalAriaLabel: originalLabel, modifiedAriaLabel: modifiedLabel });
    editor.getOriginalEditor().updateOptions({ ariaLabel: originalLabel });
    editor.getModifiedEditor().updateOptions({ ariaLabel: modifiedLabel });
  }, [originalLabel, modifiedLabel]);
  useEffect(() => {
    if (managedClipboard) return;
    const editor = instance.current;
    if (!editor) return;
    const dispose = installComparisonClipboard([editor.getOriginalEditor(), editor.getModifiedEditor()], clipboardPlatform,
      (error) => setCopyError(errorMessage(error)));
    let removed = false;
    const remove = () => { if (!removed) { removed = true; dispose(); } };
    removeClipboard.current = remove;
    return () => { remove(); if (removeClipboard.current === remove) removeClipboard.current = null; };
  }, [original, modified, name, clipboardPlatform, managedClipboard]);
  return <><div className="comparison-editor" ref={host} />{copyError && <p className="error-detail" role="alert">{copyError}</p>}</>;
}
