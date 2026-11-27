// main temporarily enables column selection during an Alt-drag, then restores
// the toolbar preference when the pointer is released or the window loses focus.
export function columnSelectionOptions(enabled) {
  return { columnSelection: !!enabled, multiCursorModifier: enabled ? 'ctrlCmd' : 'alt' };
}

export function installColumnSelection(editor, host, persistent) {
  let transient = false;
  const get = () => persistent() || transient;
  const set = (value) => {
    if (transient === value) return;
    transient = value;
    editor.updateOptions(columnSelectionOptions(get()));
  };
  const down = (event) => { if (event.button === 0) set(event.altKey); };
  const move = (event) => {
    if (!(event.buttons & 1)) set(false);
    else if (event.altKey) set(true);
  };
  const reset = () => set(false);
  const owner = host.ownerDocument;
  const window = owner.defaultView;
  const listeners = [
    [host, 'pointerdown', down], [host, 'mousedown', down],
    [window, 'pointermove', move], [window, 'mousemove', move],
    [window, 'pointerup', reset], [window, 'mouseup', reset],
    [window, 'pointercancel', reset], [window, 'blur', reset],
    [owner, 'visibilitychange', reset],
  ];
  listeners.forEach(([target, event, handler]) => target.addEventListener(event, handler, true));
  editor.isColumnSelectionMode = get;
  return { get, options: () => columnSelectionOptions(get()), dispose() {
    listeners.forEach(([target, event, handler]) => target.removeEventListener(event, handler, true));
    delete editor.isColumnSelectionMode;
  } };
}
