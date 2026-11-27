import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { monaco, loadLanguageResources } from '../editor/runtime.js';
import { installEditorClipboard } from '../editor/editorClipboard.js';
import { useEditorTheme } from '../themes/EditorThemeContext.jsx';
import { editorTypographyOptions } from '../editor/editorPreferences.js';
import { desktop } from '../../platform/desktop.js';
import { t, errorMessage } from '../../i18n/zh-Hans.js';
import { scriptCodeClipboard } from './scriptCodeClipboard.js';

export const ScriptCodeEditor = forwardRef(function ScriptCodeEditor({ scriptId, source, editable, busy,
  appearance, onChange, clipboardPlatform = desktop }, forwardedRef) {
  const editorTheme = useEditorTheme(monaco, appearance.themePackId, appearance.theme);
  const host = useRef(null), instance = useRef(null), modelRef = useRef(null);
  const latest = useRef(null), settingSource = useRef(false);
  latest.current = { editorTheme, source, editable, busy, appearance, onChange };
  const [error, setError] = useState(null);
  useLayoutEffect(() => {
    setError(null);
    const initial = latest.current;
    const uri = monaco.Uri.parse(`inmemory://scripts/${crypto.randomUUID()}/${encodeURIComponent(scriptId)}.js`);
    const model = monaco.editor.createModel(initial.source, 'javascript', uri);
    const editor = monaco.editor.create(host.current, {
      model, theme: initial.editorTheme,
      automaticLayout: true, ...editorTypographyOptions({ ...initial.appearance, fontSize: 12 }),
      minimap: { enabled: false }, scrollBeyondLastLine: false, padding: { top: 8, bottom: 8 },
      readOnly: !initial.editable || initial.busy, domReadOnly: !initial.editable || initial.busy,
      lineNumbers: 'on', wordWrap: 'off', tabSize: 2, insertSpaces: true, editContext: false,
      emptySelectionClipboard: false, copyWithSyntaxHighlighting: false,
      ariaLabel: t('app.script_source'),
    });
    instance.current = editor; modelRef.current = model;
    let disposed = false;
    const command = async id => {
      if (disposed || model.isDisposed()) return false;
      try {
        setError(null);
        if (['cut', 'copy', 'paste'].includes(id)) {
          return await scriptCodeClipboard(editor, clipboardPlatform, id, () => !disposed && instance.current === editor);
        }
        if (id === 'select-all') {
          editor.setSelection(model.getFullModelRange()); return true;
        }
        if (id === 'find' || id === 'replace') {
          if (id === 'replace' && editor.getRawOptions().readOnly) return false;
          const action = editor.getAction(id === 'find' ? 'actions.find' : 'editor.action.startFindReplaceAction');
          if (!action) return false;
          await action.run(); return true;
        }
        if (['undo', 'redo'].includes(id) && !editor.getRawOptions().readOnly) {
          editor.trigger('script-code', id, null); return true;
        }
        return false;
      } catch (failure) { if (!disposed) setError(errorMessage(failure)); return false; }
    };
    const node = host.current;
    node.scriptCodeCommand = command;
    const focus = () => { if (!disposed && instance.current === editor) editor.focus(); };
    node.scriptCodeFocus = focus;
    const removeClipboard = installEditorClipboard(editor, node, command);
    const content = model.onDidChangeContent(() => {
      if (!settingSource.current && latest.current.editable && !latest.current.busy) {
        latest.current.onChange(model.getValue());
      }
    });
    return () => {
      disposed = true; removeClipboard(); content.dispose();
      if (node.scriptCodeCommand === command) delete node.scriptCodeCommand;
      if (node.scriptCodeFocus === focus) delete node.scriptCodeFocus;
      if (instance.current === editor) { instance.current = null; modelRef.current = null; }
      try { editor.dispose(); } finally { model.dispose(); }
    };
  }, [scriptId, clipboardPlatform]);
  useLayoutEffect(() => {
    const model = modelRef.current;
    if (!model || model.isDisposed() || model.getValue() === source) return;
    settingSource.current = true;
    try { model.setValue(source); } finally { settingSource.current = false; }
  }, [source, scriptId]);
  useLayoutEffect(() => {
    instance.current?.updateOptions({ readOnly: !editable || busy, domReadOnly: !editable || busy });
  }, [editable, busy]);
  useLayoutEffect(() => {
    instance.current?.updateOptions(editorTypographyOptions({ ...appearance, fontSize: 12 }));
  }, [appearance]);
  useImperativeHandle(forwardedRef, () => ({
    focus: () => instance.current?.focus(),
    async format() {
      const editor = instance.current, model = modelRef.current;
      if (!editor || !model || !latest.current.editable || latest.current.busy) return false;
      const version = model.getVersionId();
      try {
        await loadLanguageResources('javascript');
        if (instance.current !== editor || model.isDisposed() || editor.getModel() !== model
          || model.getVersionId() !== version || !latest.current.editable || latest.current.busy) return false;
        await editor.getAction('editor.action.formatDocument')?.run();
        return true;
      } catch (failure) {
        if (instance.current === editor) setError(errorMessage(failure));
        return false;
      }
    },
  }), []);
  return <div className="script-code-container">
    <div className="script-code-editor" ref={host} data-script-code-editor aria-label={t('app.script_source')} />
    {error && <p className="script-code-error" role="alert">{error}</p>}
  </div>;
});
