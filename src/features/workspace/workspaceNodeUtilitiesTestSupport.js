import { harness, node, root } from './workspaceTestSupport.js';
import { WorkspaceNodeUtilities } from './WorkspaceNodeUtilities.js';

export async function utilityFixture() {
  const h = harness(), folder = root();
  h.trees.set(folder.rootId, [node('file'), node('branch', true), node('sibling', true), node('branch-shadow', true)]);
  h.trees.set('branch', [node('child', true), node('leaf')]);
  h.trees.set('child', [node('deep', true), node('nested-file')]);
  h.trees.set('deep', [node('deep-file')]);
  h.trees.set('sibling', [node('sibling-file')]);
  h.trees.set('branch-shadow', [node('shadow-file')]);
  await h.pick(folder);
  for (const id of ['branch', 'child', 'deep', 'sibling', 'branch-shadow']) await h.store.toggleDirectory(id);
  const state = { reads: [], shows: [], writes: [], events: [], text: '/native/原始 % 文本.txt' };
  const response = request => ({ workspaceId: request.workspaceId, nodeId: request.nodeId,
    entry: { ...h.store.getNode(request.nodeId) } });
  h.platform.readWorkspaceNodeText = async request => { state.reads.push(request); return { ...response(request), text: state.text }; };
  h.platform.showWorkspaceNode = async request => { state.shows.push(request); return { ...response(request), mode: 'selectionRequested' }; };
  h.platform.writeClipboardText = async request => { state.writes.push(request); };
  h.platform.readClipboard = () => { throw new Error('These actions must not read the clipboard'); };
  const controller = new WorkspaceNodeUtilities({ workspace: h.store, onEvent: result => state.events.push(result) });
  return { ...h, workspace: h.store, folder, state, controller, response };
}

export function replaceUtilityNode(f, id, changes = {}) {
  f.workspace.directories = Object.fromEntries(Object.entries(f.workspace.directories).map(([directoryId, directory]) =>
    [directoryId, { ...directory, entries: directory.entries.map(entry => entry.id === id ? Object.freeze({ ...entry, ...changes }) : entry) }]));
  f.workspace.reconcile();
  f.workspace.publish();
}

export function removeUtilityNode(f, id) {
  f.workspace.directories = Object.fromEntries(Object.entries(f.workspace.directories).map(([directoryId, directory]) =>
    [directoryId, { ...directory, entries: directory.entries.filter(entry => entry.id !== id) }]));
  f.workspace.reconcile();
  f.workspace.publish();
}
