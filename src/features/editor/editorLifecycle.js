export function rememberEditorView(instance, model, views) {
  if (model && !model.isDisposed?.()) views.set(model.uri.toString(), instance.saveViewState());
}

// This changes only the editor's view. DocumentSession remains the owner of
// the text model, its original line endings and undo/redo history.
export function bindEditorDocument(instance, model, views, focus = false) {
  if (!instance || instance.getModel() === model) return false;
  rememberEditorView(instance, instance.getModel(), views);
  instance.setModel(model);
  if (model) {
    const state = views.get(model.uri.toString());
    if (state) instance.restoreViewState(state);
    if (focus) instance.focus();
  }
  return true;
}

export function registerEditorInstance(instance, onReady) {
  if (!instance || !onReady) return () => {};
  onReady(instance);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    // The captured callback and instance prevent a late cleanup from clearing
    // a newer editor that now occupies the same primary/secondary role.
    onReady(null, instance);
  };
}
