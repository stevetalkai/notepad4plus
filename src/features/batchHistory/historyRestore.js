import { contributions } from '../../extensions.js';

// Extensions add restoring a history run through
// `historyRestore: { create(store), Status }`. create returns the store's
// operation ({ restore(), cancel(), reconcile(root) }), which publishes the
// store's restore fields; Status shows them ({ state, actions }). It may also
// carry badge and guard() (see extensions.js) for the restore button.
export const historyRestore = () => contributions('historyRestore')[0] ?? null;
