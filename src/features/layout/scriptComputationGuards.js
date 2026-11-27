// An extension's file write may freeze its own sources and targets, so ordinary
// computation can still read a separate editor snapshot while it owns the save
// barrier. A newer rename/restore barrier still protects the editor.
export function scriptComputationFileBlocked({ session, folderReplace, batchHistory, extensions = [] }) {
  const pending = session.fileRenamePending;
  return !!folderReplace?.store.getSnapshot().executing || !!batchHistory?.store.getSnapshot().restoring
    || extensions.some(part => part.blocksScriptComputation)
    || (!!pending && !extensions.some(part => part.ownsFileOperation?.(pending)));
}

export function isScriptComputationAction(id) {
  return ['scripts', 'script-list', 'script-selection'].includes(id)
    || /^script-slot-[1-9]$/.test(id) || id.startsWith('script-menu:');
}
