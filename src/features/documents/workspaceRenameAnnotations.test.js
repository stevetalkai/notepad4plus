import test from 'node:test';
import assert from 'node:assert/strict';
import { annotationWorkspaceHarness } from '../annotations/annotationWorkspaceTestSupport.js';
import { editModel } from '../annotations/annotationTestSupport.js';
import { WorkspaceStore } from '../workspace/WorkspaceStore.js';
import { WorkspaceRenameOperations } from '../workspace/WorkspaceRenameOperations.js';
import { page } from '../workspace/workspaceTestSupport.js';

async function fixture(t) {
  const paths = ['/generated/a/old/one.txt', '/generated/a/old/two.txt'];
  const h = annotationWorkspaceHarness({ seed: paths.map((path, index) => ({ path, recordId: `source-${index}`,
    bookmarks: [{ line: index + 1 }], markers: [{ line: 3, styleId: index ? 'green' : 'red' }] })) });
  h.add('one', paths[0]); h.add('two', paths[1]); h.add('outside', '/generated/a/old-other/one.txt');
  let renamed = false;
  const directory = () => ({ id: 'folder', name: renamed ? 'new' : 'old', path: `/generated/a/${renamed ? 'new' : 'old'}`, isDirectory: true });
  const children = () => paths.map((path, index) => ({ id: `node-${index}`, name: path.split('/').at(-1),
    path: renamed ? path.replace('/old/', '/new/') : path, isDirectory: false }));
  h.platform.listWorkspaceDirectory = async request => page(request, request.directoryId === 'root-node' ? [directory()] : children());
  const workspace = new WorkspaceStore({ platform: h.platform });
  workspace.replaceRoot({ ...h.workspace.root, rootId: 'root-node', name: 'a' });
  h.workspace.root = workspace.capture();
  await workspace.loadDirectory('root-node'); await workspace.toggleDirectory('folder');
  h.store.connect(h.session, { workspace, platform: h.platform }); await h.store.flushPersistence();
  h.platform.renameWorkspaceNode = async () => {
    renamed = true;
    return { workspaceId: workspace.capture().id, parentId: 'root-node', entry: directory(), nodes: [directory(), ...children()],
      documents: paths.map((oldPath, index) => ({ id: index ? 'two' : 'one', oldPath,
        path: oldPath.replace('/old/', '/new/'), name: oldPath.split('/').at(-1), version: `version-${index ? 'two' : 'one'}` })),
      unchanged: false, confirmed: true, warning: null };
  };
  const controller = new WorkspaceRenameOperations({ workspace, session: h.session });
  t.after(() => { controller.dispose(); workspace.dispose(); h.dispose(); });
  return { ...h, workspace, controller, paths };
}

test('directory rename publishes each opened document path once and moves its bookmarks and colours while preserving model undo anchors', async t => {
  const h = await fixture(t), one = h.store.documents.get('one'), two = h.store.documents.get('two');
  const models = [one.model, two.model], controllers = [one.controller, two.controller];
  editModel(models[0], { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'inserted\n');
  await h.store.flushPersistence();
  const baseline = h.session.entries.get('one').savedVersion;
  const result = await h.controller.rename('folder', 'new'); await h.store.flushPersistence();
  assert.deepEqual(result.applied, ['one', 'two']);
  assert.equal(h.session.entries.get('one').savedVersion, baseline); assert.equal(h.session.entries.get('one').metadata.dirty, true);
  assert.equal(h.session.entries.get('outside').metadata.path, '/generated/a/old-other/one.txt');
  for (const [index, id] of ['one', 'two'].entries()) {
    assert.equal(h.session.getBuffer(id), models[index]); assert.equal(h.store.documents.get(id).controller, controllers[index]);
    const destination = h.paths[index].replace('/old/', '/new/');
    assert.equal(h.records.has(h.paths[index]), false); assert.ok(h.records.get(destination).bookmarks.length);
    assert.equal(h.records.get(destination).markers[0].styleId, index ? 'green' : 'red');
  }
  const moves = h.calls.filter(call => call.type === 'move');
  assert.deepEqual(moves.map(call => [call.documentId, call.recordId]), [['one', 'source-0'], ['two', 'source-1']]);
  assert.equal(h.workspace.expanded.has('folder'), true);
  await models[0].undo(); await h.store.flushPersistence();
  assert.equal(h.session.entries.get('one').metadata.dirty, false);
  assert.deepEqual(h.records.get('/generated/a/new/one.txt').bookmarks.map(item => item.line), [1]);
  assert.deepEqual(h.records.get('/generated/a/new/one.txt').markers.map(item => [item.line, item.styleId]), [[3, 'red']]);
});

test('accepted annotation moves with pending disk saves keep marks and can be retried without moving an old binding again', async t => {
  const h = await fixture(t), warning = { kind: 'bookmarks', code: 'workspaceAnnotationsWrite', detail: 'generated write failure', pendingSave: true };
  h.platform.writeWarning = [warning]; h.platform.readWarning = [warning];
  await h.controller.rename('folder', 'new'); await h.store.flushPersistence();
  assert.equal(h.store.getSnapshot().warnings[0].pendingSave, true);
  await h.store.flushPersistence({ beforeRelease: true });
  await assert.rejects(h.store.flushPersistence({ beforeRelease: true, beforeQuit: true }), value => value.pendingSave === true);
  h.platform.retryWorkspaceAnnotations = async () => {
    h.calls.push({ type: 'retry' }); h.platform.readWarning = []; h.platform.writeWarning = [];
    return h.platform.snapshot();
  };
  await h.store.retryPersistence(); await h.store.flushPersistence({ beforeRelease: true, beforeQuit: true });
  assert.equal(h.store.getSnapshot().warning, null);
  assert.equal(h.calls.filter(call => call.type === 'move').length, 2);
  assert.equal(h.calls.filter(call => call.type === 'retry').length, 1);
  assert.deepEqual(h.records.get('/generated/a/new/one.txt').bookmarks.map(item => item.line), [1]);
  assert.equal(h.records.get('/generated/a/new/one.txt').markers[0].styleId, 'red');
  assert.deepEqual(h.records.get('/generated/a/new/two.txt').bookmarks.map(item => item.line), [2]);
});
