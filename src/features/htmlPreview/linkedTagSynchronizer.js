// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/linkedTagSynchronizer.js.
import { repairForEditedHTMLTag } from "./linkedTagEditing.js";

export function createHTMLLinkedTagSynchronizer(isAllowed, isEnabled) {
  let snapshot = null;
  let synchronizing = false;

  const reset = model => {
    snapshot = isAllowed(model) ? { model, text: model.getValue() } : null;
  };

  return {
    reset,
    synchronize(monaco, model, event) {
      if (synchronizing) return false;
      const previous = snapshot;
      reset(model);
      if (!snapshot || previous?.model !== model || !isEnabled()
        || event?.isFlush || event?.isUndoing || event?.isRedoing
        || event?.changes?.length !== 1) return false;

      const change = event.changes[0];
      // Native replacements/model resets must never reuse an old pairing.
      const expected = previous.text.slice(0, change.rangeOffset)
        + change.text + previous.text.slice(change.rangeOffset + change.rangeLength);
      if (expected !== snapshot.text) return false;
      const repair = repairForEditedHTMLTag(previous.text, change);
      if (!repair) return false;

      const start = model.getPositionAt(repair.startOffset);
      const end = model.getPositionAt(repair.endOffset);
      synchronizing = true;
      try {
        // Join the original edit's undo group, including when the paired tag
        // precedes the user's edit and changes its offset.
        model.pushEditOperations(null, [{
          range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column),
          text: repair.text,
        }], () => null);
      } finally {
        reset(model);
        synchronizing = false;
      }
      return true;
    },
  };
}
