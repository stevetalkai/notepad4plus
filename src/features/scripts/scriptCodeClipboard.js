const coordinates = ['startLineNumber', 'startColumn', 'endLineNumber', 'endColumn'];
const rangesOf = editor => (editor.getSelections() ?? []).map(range =>
  Object.fromEntries(coordinates.map(key => [key, range[key]])));
const empty = range => range.startLineNumber === range.endLineNumber && range.startColumn === range.endColumn;

// This editor owns an isolated draft model, never a DocumentSession buffer.
// Native clipboard acknowledgements must still refer to the captured selection.
export async function scriptCodeClipboard(editor, platform, id, isCurrent) {
  const model = editor.getModel();
  if (!model || model.isDisposed() || !isCurrent()) return false;
  const write = id !== 'copy';
  if (write && editor.getRawOptions().readOnly) return false;
  const ranges = rangesOf(editor), version = model.getVersionId();
  const selected = ranges.filter(range => !empty(range));
  if (!ranges.length || (id !== 'paste' && !selected.length)) return true;
  let changed = false;
  const subscriptions = [editor.onDidChangeCursorSelection(() => { changed = true; }),
    editor.onDidBlurEditorText(() => { changed = true; })];
  const writable = () => isCurrent() && !changed && !model.isDisposed() && editor.getModel() === model
    && model.getVersionId() === version && !editor.getRawOptions().readOnly
    && JSON.stringify(rangesOf(editor)) === JSON.stringify(ranges);
  try {
    let edits;
    if (id === 'paste') {
      const payload = await platform.readClipboardText();
      if (!writable()) throw { code: 'clipboardTargetChanged' };
      if (!payload.text) return true;
      edits = ranges.map(range => ({ range, text: payload.text, forceMoveMarkers: true }));
    } else {
      const text = selected.map(range => model.getValueInRange(range)).join('\n');
      await platform.writeClipboardText({ text });
      if (id === 'copy') return true;
      if (!writable()) throw { code: 'clipboardTargetChanged' };
      edits = selected.map(range => ({ range, text: '', forceMoveMarkers: true }));
    }
    editor.pushUndoStop();
    try { editor.executeEdits(`script-${id}`, edits); }
    finally { editor.pushUndoStop(); }
    return true;
  } finally { subscriptions.forEach(subscription => subscription.dispose()); }
}
