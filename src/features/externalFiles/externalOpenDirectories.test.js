import test from 'node:test';
import assert from 'node:assert/strict';
import { ExternalOpenFilesController } from './ExternalOpenFilesController.js';
import { externalOpenFiles } from './externalOpenFiles.js';

const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture(files) {
  const calls = { opened: [], notices: [], finished: [], errors: [] };
  let queue = structuredClone(files);
  const session = { disposed: false, entries: new Map(), subscribe: () => () => {},
    platform: {
      onExternalOpenFiles: async () => () => {},
      listExternalOpenFiles: async () => structuredClone(queue),
      finishExternalFile: async id => { calls.finished.push(id); queue = queue.filter(file => file.id !== id); },
    } };
  const packageController = { subscribe: () => () => {}, unavailable: () => false };
  const controller = new ExternalOpenFilesController({ session, packageController, getBlocked: () => false,
    onError: async error => { calls.errors.push(error); },
    openWorkspace: async id => { calls.opened.push(id); }, onNotice: (key, params) => calls.notices.push([key, params]) });
  return { controller, calls };
}

test('a lone folder opens as the workspace; folders among other items give one notice (fixed main 5781-5804)', async () => {
  assert.deepEqual(externalOpenFiles([{ id: 'p', kind: 'scriptPackage', fileName: 'a.nppscript' },
    { id: 's', kind: 'skippedDirectory', fileName: 'b' }, { id: 'd', kind: 'document', fileName: 'c.txt' },
    { id: 'w', kind: 'directory', fileName: 'w' }]).map(file => file.id), ['d', 'w', 's', 'p']);
  assert.throws(() => externalOpenFiles([{ id: 'x', kind: 'folder', fileName: 'x' }]), { code: 'externalOpenUnavailable' });

  const lone = fixture([{ id: 'w', kind: 'directory', fileName: 'project' }]);
  await lone.controller.connect(); await flush();
  assert.deepEqual([lone.calls.opened, lone.calls.finished, lone.calls.errors], [['w'], ['w'], []]);

  const mixed = fixture([{ id: 'a', kind: 'skippedDirectory', fileName: 'one' }, { id: 'b', kind: 'skippedDirectory', fileName: 'two' }]);
  await mixed.controller.connect(); await flush();
  assert.deepEqual(mixed.calls.notices, [['app.drag_includes_placeholder_directories_directory_import_is_not_supported', { count: 2 }]]);
  assert.deepEqual([mixed.calls.opened, mixed.calls.finished], [[], ['a', 'b']]);

  const failing = fixture([{ id: 'w', kind: 'directory', fileName: 'gone' }]);
  failing.controller.openWorkspace = async () => { throw { code: 'workspaceRecordMissing' }; };
  await failing.controller.connect(); await flush();
  assert.deepEqual(failing.calls.errors, [{ code: 'workspaceRecordMissing', detail: 'gone' }]);
  assert.deepEqual(failing.calls.finished, ['w'], 'a failed folder leaves the queue after reporting');
});
