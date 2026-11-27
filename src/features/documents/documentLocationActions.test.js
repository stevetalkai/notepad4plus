import test from 'node:test';
import assert from 'node:assert/strict';
import { handleDocumentLocationAction } from './documentLocationActions.js';

function fixture(path = '/work/notes 中文.txt', mode = 'selectionRequested') {
  const calls = [], notices = [];
  const session = { entries: new Map([['doc', { metadata: { name: 'notes 中文.txt', path } }]]),
    platform: { writeClipboardText: async request => calls.push(['copy', request]), revealDocument: async id => { calls.push(['reveal', id]); return { mode }; } } };
  const run = id => handleDocumentLocationAction({ id, documentId: 'doc', session, notify: (key, params, type) => notices.push([key, params, type]) });
  return { run, calls, notices };
}

test('Show in File Manager and Copy File Path act on the saved document by id', async () => {
  const f = fixture();
  assert.equal(await f.run('reveal-document'), true);
  assert.equal(await f.run('copy-document-path'), true);
  assert.deepEqual(f.calls, [['reveal', 'doc'], ['copy', { text: '/work/notes 中文.txt', columnBlockLineCount: null }]]);
  assert.deepEqual(f.notices, [['app.workspace_reveal_requested', { name: 'notes 中文.txt' }, 'success'],
    ['app.workspace_file_path_copied', {}, 'success']]);
  const parent = fixture(undefined, 'parentOpened');
  await parent.run('reveal-document');
  assert.equal(parent.notices[0][0], 'app.workspace_reveal_parent_requested');
  const unsaved = fixture(null);
  await unsaved.run('copy-document-path');
  assert.deepEqual([unsaved.calls, unsaved.notices[0][0]], [[], 'app.current_tab_is_not_saved_yet_cannot_reveal_location']);
  assert.equal(await f.run('file-info'), false);
});
