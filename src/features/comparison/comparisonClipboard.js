import { installEditorClipboard } from '../editor/editorClipboard.js';
import { copyPreviewSelection } from '../editor/previewClipboard.js';

// The comparison dialog holds the document operation lock. Its immutable
// preview models therefore have a separate copy path, with no document edits.
export function installComparisonClipboard(editors, platform, onError) {
  let disposed = false;
  let copying = false;
  let unsubscribe = null;
  const copy = async (editor) => {
    if (disposed || copying) return;
    copying = true;
    try { await copyPreviewSelection(editor, platform); }
    catch (error) { if (!disposed) onError(error); }
    finally { copying = false; }
  };
  const removers = editors.map((editor) => installEditorClipboard(editor, editor.getDomNode(),
    (id) => { if (id === 'copy') return copy(editor); }));
  if (platform.onMenu) {
    platform.onMenu((id) => {
      const focused = editors.find((editor) => editor.hasTextFocus());
      if (id === 'copy' && focused) copy(focused);
    }).then((remove) => { if (disposed) remove(); else unsubscribe = remove; })
      .catch((error) => { if (!disposed) onError(error); });
  }
  return () => { disposed = true; unsubscribe?.(); removers.forEach((remove) => remove()); };
}
