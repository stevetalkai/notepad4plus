// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/sqlPreview/previewPreference.js.
// Disposing the preview cancels pending hovers, removes the popup and decorations,
// and stops SQL parsing. Keep this owner separate from the editor's React state.
export function createSQLPreviewPreference({ createController, enabled = false }) {
  let controller = null;
  let disposed = false;

  const setEnabled = value => {
    if (disposed || typeof value !== "boolean") return;
    if (value) {
      if (!controller) controller = createController();
    } else {
      controller?.dispose();
      controller = null;
    }
  };

  setEnabled(enabled);
  return {
    setEnabled,
    dispose() {
      if (disposed) return;
      setEnabled(false);
      disposed = true;
    },
  };
}
