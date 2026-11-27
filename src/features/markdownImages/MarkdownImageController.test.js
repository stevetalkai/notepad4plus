import test from 'node:test';
import assert from 'node:assert/strict';
import { DocumentSession } from '../documents/DocumentSession.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { annotationModel, editModel } from '../annotations/annotationTestSupport.js';
import { MarkdownImageController } from './MarkdownImageController.js';

const view = { kind: 'edit', sessionId: 'session-1', fileName: 'a.png', originalWidth: 1396, originalHeight: 10,
  defaultWidth: 698, defaultHeight: 5, previewDataURL: 'data:image/png;base64,', replacing: false };
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };

function fixture(t, platform = {}, { path = '/docs/notes.md' } = {}) {
  const calls = [], notices = []; let blocked = false;
  const session = new DocumentSession({ createBuffer: file => annotationModel(file.text, file.id), platform: {} });
  session.add({ id: 'primary', name: 'notes.md', text: '# Title\nline\n', path });
  session.add({ id: 'other', name: 'other.md', text: '# Other\n', path: '/docs/other.md' }); session.activate('primary');
  session.getBuffer('primary').requestedLanguage = 'markdown'; session.getBuffer('other').requestedLanguage = 'markdown';
  const split = new SplitEditors(session); split.connect();
  const editor = { model: session.getBuffer('primary'), selection: { startLineNumber: 2, startColumn: 5, endLineNumber: 2, endColumn: 5 },
    getModel() { return this.model; }, setModel(value) { this.model = value; }, getSelection() { return this.selection; },
    getSelections() { return [this.selection]; }, pushUndoStop() { this.model.pushStackElement(); },
    executeEdits(source, edits) { calls.push(['edit', source, edits[0].text]); this.model.pushEditOperations([], edits, () => null); return true; },
    focus: () => calls.push(['focus']) };
  split.onReady('primary', editor);
  const native = new Proxy({ ...platform }, { get: (target, name) => target[name] ?? (async request => { calls.push([name, request]); return null; }) });
  const controller = new MarkdownImageController({ session, split: { controller: split }, platform: native, getBlocked: () => blocked,
    notify: (key, params, type = 'success') => notices.push([key, params, type]) });
  t.after(() => { controller.dispose(); split.dispose(); session.dispose(); });
  return { session, split, editor, controller, calls, notices, model: session.getBuffer('primary'), setBlocked: value => { blocked = value; } };
}

test('unsaved documents warn without asking native code for a picker', async t => {
  const f = fixture(t, { pickMarkdownImage: async () => { throw new Error('should not pick'); } }, { path: null });
  assert.equal(await f.controller.insert(), false);
  assert.deepEqual(f.notices, [['app.no_file_path_document_not_saved', {}, 'warning']]);
});

test('a picked GIF is copied unchanged and inserted once at the cursor of the same document', async t => {
  const f = fixture(t, {
    pickMarkdownImage: async request => { assert.equal(request.documentId, 'primary'); return { kind: 'copy', sessionId: 'gif', fileName: 'a.gif' }; },
    insertMarkdownImageOriginal: async request => { assert.deepEqual(request, { sessionId: 'gif', documentId: 'primary' });
      return { markdown: '![a](notes.assets/a.gif)', count: 1, assetDirectoryName: 'notes.assets', width: null, height: null }; },
  });
  assert.equal(await f.controller.insert(), true);
  assert.equal(f.model.getValue(), '# Title\nline![a](notes.assets/a.gif)\n');
  assert.deepEqual(f.notices.at(-1), ['app.markdown_image_assets_inserted_placeholder', { count: 1, directory: 'notes.assets' }, 'success']);
  await f.model.undo(); assert.equal(f.model.getValue(), '# Title\nline\n');
});

test('editing opens the dialog; a save failure keeps it open and a standard save inserts the result', async t => {
  const saves = [];
  const f = fixture(t, {
    pickMarkdownImage: async () => view,
    saveMarkdownImageEdit: async request => {
      saves.push(request);
      if (request.size) throw { code: 'markdownImageWrite' };
      return { kind: 'inserted', markdown: '![a-edited](notes.assets/a-edited.png)', count: 1, assetDirectoryName: 'notes.assets', width: 10, height: 1396 };
    },
  });
  await f.controller.insert();
  assert.equal(f.controller.getSnapshot().edit.view, view);
  assert.equal(await f.controller.save({ quarterTurns: 1, crop: null, size: { width: 698, height: 5 } }), false);
  assert.equal(f.controller.getSnapshot().edit.error.code, 'markdownImageWrite');
  assert.equal(await f.controller.save({ quarterTurns: 1, crop: null, size: null }), true);
  assert.deepEqual(saves.at(-1), { sessionId: 'session-1', documentId: 'primary', quarterTurns: 1, crop: null, size: null });
  assert.equal(f.controller.getSnapshot().edit, null);
  assert.ok(f.model.getValue().includes('![a-edited](notes.assets/a-edited.png)'));
  assert.deepEqual(f.notices.at(-1)[0], 'app.markdown_image_scaled_inserted_placeholder');
});

test('a changed document cancels the native session and never inserts into another model', async t => {
  const picked = deferred();
  const f = fixture(t, { pickMarkdownImage: () => picked.promise });
  const running = f.controller.insert();
  editModel(f.model, { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, 'x');
  picked.resolve(view); assert.equal(await running, false);
  assert.deepEqual(f.calls.find(([name]) => name === 'cancelMarkdownImageEdit')[1], { sessionId: 'session-1', documentId: 'primary' });
  assert.deepEqual(f.notices.at(-1), ['app.operation_canceled', {}, 'warning']);
  assert.equal(f.controller.getSnapshot().edit, null);
});

test('paste prefers a real clipboard image, warns for unsaved files and otherwise continues as text', async t => {
  let result = { kind: 'none' };
  const f = fixture(t, { readMarkdownClipboardImage: async request => { f.calls.push(['read', request]); return result; } });
  assert.equal(await f.controller.pasteImage({ editor: f.editor }), false);
  assert.equal(await f.controller.pasteImage({ editor: {} }), false, 'another editor keeps normal paste');
  result = { ...view, sessionId: 'paste' };
  assert.equal(await f.controller.pasteImage({ editor: f.editor }), true);
  assert.equal(f.controller.getSnapshot().edit.view.sessionId, 'paste');
  f.controller.cancelEdit(); result = { kind: 'unsaved' };
  assert.equal(await f.controller.pasteImage({ editor: f.editor }), true);
  assert.deepEqual(f.notices.at(-1), ['app.no_file_path_document_not_saved', {}, 'warning']);
});

test('drops insert images into the saved Markdown file and open anything else', async t => {
  const f = fixture(t, { insertDroppedMarkdownImages: async request => ({ markdown: '![a](x.png)\n![b](y.png)', count: 2,
    assetDirectoryName: 'notes.assets', request }) });
  assert.equal(await f.controller.handleDrop({ dropId: 'drop-1', images: true }), true);
  assert.ok(f.model.getValue().includes('![a](x.png)\n![b](y.png)'));
  assert.equal(await f.controller.handleDrop({ dropId: 'drop-2', images: false }), false);
  assert.deepEqual(f.calls.find(([name]) => name === 'openDroppedFiles')[1], { dropId: 'drop-2' });
});

test('hosted links come from the clipboard first, otherwise from the prompt', async t => {
  let clipboard = 'https://img.test/a.png';
  const f = fixture(t, { readClipboardText: async () => ({ text: clipboard }) });
  const target = f.controller.capture();
  assert.equal(await f.controller.hosting.insertLink(target), true);
  assert.ok(f.model.getValue().includes('![image](https://img.test/a.png)'));
  clipboard = 'not a link';
  await f.controller.hosting.insertLink(f.controller.capture());
  assert.equal(f.controller.getSnapshot().prompt.text, 'not a link');
  assert.equal(f.controller.hosting.submitPrompt('still not'), false);
  assert.deepEqual(f.notices.at(-1), ['app.markdown_image_hosting_link_invalid', {}, 'warning']);
  await f.controller.hosting.insertLink(f.controller.capture());
  assert.equal(f.controller.hosting.submitPrompt('![logo](https://img.test/b.gif)'), true);
  assert.ok(f.model.getValue().includes('![logo](https://img.test/b.gif)'));
});


test('restoring a local source replaces the first matching hosted image only when recorded', async t => {
  let found = { localMarkdownUrl: 'img/a.png' };
  const f = fixture(t, { findMarkdownHostedSource: async () => { if (found.code) throw found; return found; } });
  f.model.setValue('![a](https://img.test/a.png) ![b](https://img.test/a.png)');
  assert.equal(await f.controller.hosting.restoreLocal(f.controller.capture(), 'https://img.test/a.png'), true);
  assert.equal(f.model.getValue(), '![a](img/a.png) ![b](https://img.test/a.png)');
  found = { code: 'markdownHostedSourceMissing' };
  assert.equal(await f.controller.hosting.restoreLocal(f.controller.capture(), 'https://img.test/a.png'), false);
  assert.deepEqual(f.notices.at(-1), ['app.markdown_image_hosting_local_source_missing', {}, 'warning']);
});
