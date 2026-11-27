import { contributions } from '../../extensions.js';

// Extensions add features to the main window through `workspace: [hook]`.
// Each hook runs on every render with
// { session, split, getBlocked, getWriteBlocked, isExtensionProtected, services }:
// getBlocked() is true while other work in the window must not be interrupted,
// getWriteBlocked() while workspace files must not be written, and
// isExtensionProtected() while any extension's protected() is true. Another
// extension's dialog or file write counts as other work; one's own does not.
// services holds app controllers an extension works through: markdownImages,
// runAction(id), ai (the AI controller: ensureKey, confirmRun),
// notify(key, params, type), show(dialog), workspace (the workspace store),
// comparison, cancelNavigation() and noteWorkspaceWrite(result), which
// refreshes the open history list.
// It returns its part of the window; every field is optional:
//   modal            one of its dialogs is open, so other work pauses
//   protected()      checked when other work starts; true while it must not be disturbed
//   fileOperation    true while it writes workspace files; other writes and
//                    most commands wait, saving is still allowed
//   blocksScriptComputation  true while ordinary scripts must not compute
//   ownsFileOperation(pending)  true when the pending rename barrier is its own
//   handleAction(id) async; true when it consumed a window action (close, copy, ...)
//   handleCommand(id, { target }) async; target is the editor/document captured
//                    when the action started; true when it ran its own command,
//                    after the window's busy checks and alongside AI commands
//   notice           { localizationKey, params } or text shown in the status bar
//   titleSuffix      text appended to the window title, e.g. a trial countdown
//   statusItems      elements shown in the status bar after the path, e.g. a badge
//   jsonTools        { render({ disabled }), close() }: a section of the JSON tools panel
//   editorControls   ({ structureAvailable, previewKind }) => controls over the editor
//   markdownActions  { [block action id]: handler }; the block menu shows an action
//                    such as image.uploadLocal only when some handler exists
//   markdownImageEditTools  [({ edit, busy }) => element] in the image edit dialog
//   sidebar          ({ busy }) => a section of the workspace sidebar
//   panel            an element below the editor, shown in the normal display mode
//   setTemporarilyHidden(hidden)  other work covers the window; hide its panels
//   historyRestored({ root, run, result })  a history run was restored
//   dialogs          elements rendered at the top level of the window
//   macImportLists   history lists the macOS import can fill (see migration/macImportPlan.js)
//   scriptActions    { [name]: (panel, ...args) => plain data } for script panel
//                    sections; panel is the main window's script panel state
export function useWorkspaceExtensions({ runtime, getBlocked, getWriteBlocked, ...context }) {
  // Extensions register before the app starts, so the hook order never changes.
  const others = index => runtime.current.parts.some((part, other) => other !== index && (part.modal || part.fileOperation));
  return contributions('workspace').map((useExtension, index) => useExtension({ ...context,
    getBlocked: () => getBlocked() || others(index), getWriteBlocked: () => getWriteBlocked() || others(index) }));
}

export const extensionModal = parts => parts.some(part => part.modal);

export const extensionProtected = parts => parts.some(part => part.protected?.());

export const extensionFileOperation = parts => parts.some(part => part.fileOperation);

export const extensionNotice = parts => parts.find(part => part.notice)?.notice ?? null;

export async function handleExtensionAction(parts, id) {
  for (const part of parts) if (await part.handleAction?.(id)) return true;
  return false;
}

export async function handleExtensionCommand(parts, id, context) {
  for (const part of parts) if (await part.handleCommand?.(id, context)) return true;
  return false;
}

export const extensionScriptActions = parts => Object.assign({}, ...parts.map(part => part.scriptActions ?? {}));
