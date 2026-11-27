import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { pastePlainTextImage } from './plainTextImagePaste.js';

function fixture({ text = '', choice = 'ok', saved = true } = {}) {
  const calls = { probes: 0, saves: [], inserts: [], notices: [] };
  const f = setup({ readClipboardText: async () => ({ text }),
    readMarkdownClipboardImage: async () => { calls.probes++; return { kind: 'unsaved' }; },
    saveDocument: async request => { calls.saves.push(request); return saved ? { ...request, path: '/created.md', name: 'created.md' } : null; } });
  const editor = { getModel: () => f.buffer };
  f.buffer.getVersionId = f.buffer.getAlternativeVersionId; f.buffer.requestedLanguage = 'plaintext';
  const args = { session: f.session, target: { documentId: f.id, model: f.buffer, editor }, show: async () => choice,
    notify: (...args) => calls.notices.push(args), setLanguage: async language => { f.buffer.preferredLanguage = language; },
    insertImage: async target => calls.inserts.push(target) };
  return { ...f, calls, args };
}
test('image-only paste converts and saves the captured untitled document before opening image insertion', async () => {
  const f = fixture(); const primary = f.session.newDocument();
  await pastePlainTextImage(f.args);
  assert.equal(f.calls.saves[0].id, f.id); assert.match(f.calls.saves[0].name, /\.md$/);
  assert.equal(f.calls.inserts.length, 1); assert.equal(f.calls.inserts[0].editor.getModel(), f.buffer);
  assert.equal(f.session.activeId, primary); assert.equal(f.session.entries.get(primary).metadata.path, null);
  f.session.dispose();
});
test('a mixed text/image clipboard continues as text and never asks to convert or save', async () => {
  const f = fixture({ text: 'table\tvalue' });
  assert.equal(await pastePlainTextImage(f.args), false); assert.equal(f.calls.probes, 0); assert.equal(f.calls.saves.length, 0);
  f.session.dispose();
});
test('declining conversion or cancelling Save As preserves the unsaved document and does not insert an image', async () => {
  for (const options of [{ choice: 'cancel' }, { saved: false }]) {
    const f = fixture(options); f.buffer.setValue('原有正文');
    await pastePlainTextImage(f.args);
    assert.equal(f.buffer.getValue(), '原有正文'); assert.equal(f.session.entries.get(f.id).metadata.path, null);
    assert.equal(f.buffer.preferredLanguage ?? null, null); assert.equal(f.calls.inserts.length, 0);
    f.session.dispose();
  }
});
test('an already saved text file is not converted and late confirmation cannot modify newly typed text', async () => {
  const f = fixture(); f.session.entries.get(f.id).metadata.path = '/existing.txt';
  await pastePlainTextImage(f.args); assert.equal(f.calls.saves.length, 0); assert.equal(f.calls.inserts.length, 0);
  f.session.entries.get(f.id).metadata.path = null;
  f.args.show = async () => { f.buffer.setValue('later input'); return 'ok'; };
  await pastePlainTextImage(f.args); assert.equal(f.calls.saves.length, 0); assert.equal(f.buffer.getValue(), 'later input');
  f.session.dispose();
});
