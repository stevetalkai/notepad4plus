import test from 'node:test';
import assert from 'node:assert/strict';
import { editModel } from '../annotations/annotationTestSupport.js';
import { isMarkdownPreviewEntry } from './markdownPreviewTarget.js';
import { fixture, deferred, settle } from './markdownPreviewTestSupport.js';

test('Markdown uses the live primary wrapper without JSON size limits; task changes retain the model and undo', async t => {
  const f = fixture(t), model = f.primary.buffer;
  model.performanceLarge = true; model.getValueLength = () => 4 * 1024 * 1024;
  assert.equal(isMarkdownPreviewEntry(f.session.entries.get('primary')), true);
  const savedPath = f.session.entries.get('primary').metadata.path;
  f.session.entries.get('primary').metadata.path = null;
  await f.controller.refresh();
  assert.equal(f.calls.find(([name]) => name === 'prepare')[1].documentId, null);
  assert.equal(f.controller.getSnapshot().resourceWarning, null);
  f.session.entries.get('primary').metadata.path = savedPath; f.controller.reconcile(); await f.controller.refresh();
  assert.equal(f.controller.getSnapshot().documentId, 'primary'); assert.equal(f.split.focusedRole, 'secondary');
  const text = model.getValue();
  assert.equal(f.controller.toggleTask(2), true); assert.equal(model.getLineContent(2), '- [x] task');
  assert.equal(f.session.getBuffer('primary'), model); assert.equal(f.session.entries.get('primary').metadata.dirty, true);
  assert.equal(f.calls.some(([name]) => name === 'secondaryFocus'), false);
  await model.undo(); assert.equal(model.getValue(), text);
  await f.controller.refresh(); f.setBlocked(true); assert.equal(f.controller.toggleTask(2), false);
  f.setBlocked(false); f.session.entries.get('primary').metadata.readOnlyInEditor = true;
  assert.equal(f.controller.toggleTask(2), false); assert.equal(model.getValue(), text);
});

test('late Mermaid cannot replace newer text, another primary or a closed preview', async t => {
  const pending = [], f = fixture(t, { renderer: { renderMermaidDiagrams: stage => {
    const wait = deferred(); pending.push({ ...wait, stage }); return wait.promise;
  } } });
  const old = f.controller.refresh(); await settle();
  editModel(f.primary.buffer, { startLineNumber: 1, startColumn: 3, endLineNumber: 1, endColumn: 8 }, 'New');
  const latest = f.controller.refresh(); await settle();
  pending[1].resolve(); await latest; const current = f.preview.children[0];
  assert.ok(current.innerHTML.includes('New')); pending[0].resolve(); await old;
  assert.equal(f.preview.children[0], current); assert.equal(pending[0].stage.parentElement, null);
  const switched = f.controller.refresh(); await settle();
  f.session.activate('secondary'); f.primary.buffer = f.session.getBuffer('secondary'); f.controller.reconcile();
  const other = f.controller.refresh(); await settle(); pending[3].resolve(); await other;
  pending[2].resolve(); await switched; assert.equal(f.controller.getSnapshot().documentId, 'secondary');
  assert.equal(f.preview.children[0].innerHTML, '# Other');
  const closing = f.controller.refresh(); await settle(); f.controller.close(); pending[4].resolve(); await closing;
  assert.equal(f.controller.getSnapshot().enabled, false); assert.equal(f.preview.children.length, 0);
});

test('assets stay live until the replacement DOM is accepted; late preparation and authorization cannot reopen or lock a new version', async t => {
  const f = fixture(t); await f.controller.refresh(); const oldAssets = f.controller.assets;
  const pending = deferred(); f.renderer.renderMermaidDiagrams = () => pending.promise;
  const next = f.controller.refresh(); await settle();
  assert.equal(f.calls.some(([name, value]) => name === 'release' && value === oldAssets), false);
  pending.resolve(); await next; await settle();
  assert.equal(f.calls.some(([name, value]) => name === 'release' && value === oldAssets), true);
  f.renderer.renderMermaidDiagrams = async () => {};
  f.resources.prepare = async request => ({ contextId: `context-${request.requestId}`, requestId: request.requestId,
    baseURL: null, imageURLs: {}, imageSources: [], warnings: [{ reference: 'image.png', code: 'markdownPreviewPermissionDenied' }],
    authorizationNeeded: true, cancelled: false });
  await f.controller.refresh(); const chosen = deferred(), currentAssets = f.controller.assets;
  f.resources.authorize = () => chosen.promise; const authorizing = f.controller.authorizeImages();
  assert.equal(f.controller.getSnapshot().authorizing, true);
  editModel(f.primary.buffer, { startLineNumber: 1, startColumn: 3, endLineNumber: 1, endColumn: 8 }, 'Changed');
  assert.equal(f.controller.getSnapshot().authorizing, false); await f.controller.refresh();
  chosen.resolve({ ...currentAssets, cancelled: false }); assert.equal(await authorizing, false);
  assert.equal(f.controller.getSnapshot().authorizing, false);
  const cancelled = f.controller.assets; f.resources.authorize = async () => ({ ...cancelled, cancelled: true });
  assert.equal(await f.controller.authorizeImages(), false); assert.equal(f.controller.getSnapshot().enabled, true);
  const wait = deferred(); let request; f.resources.prepare = value => { request = value; return wait.promise; };
  const closing = f.controller.refresh(); await settle(); f.controller.close();
  wait.resolve({ ...cancelled, contextId: 'late-context', requestId: request.requestId }); await closing; await settle();
  assert.equal(f.calls.some(([name, value]) => name === 'release' && value.contextId === 'late-context'), true);
  assert.equal(f.controller.getSnapshot().enabled, false);
});

test('editing disables precise alignment without restoring selection; basic scrolling and current-only clipboard errors remain', async t => {
  const copying = deferred(), f = fixture(t, { platform: { writeClipboardText: () => copying.promise } });
  await f.controller.refresh(); f.controller.setSyncEnabled(true);
  const zone = {}; f.primary.zones = [{ id: zone }]; f.controller.sync.zones = [zone];
  const beforePosition = f.primary.position, beforeTop = f.primary.scrollTop;
  const copy = f.controller.copyAll();
  editModel(f.primary.buffer, { startLineNumber: 2, startColumn: 9, endLineNumber: 2, endColumn: 9 }, '!');
  assert.equal(f.controller.getSnapshot().syncEnabled, false); assert.equal(f.primary.position, beforePosition);
  assert.equal(f.primary.scrollTop, beforeTop - 20); assert.equal(f.primary.zones.length, 0);
  assert.equal(f.controller.getSnapshot().notice.localizationKey, 'app.markdown_sync_disabled_for_editing');
  copying.reject({ code: 'clipboardWrite' }); assert.equal(await copy, false); assert.equal(f.controller.getSnapshot().copyError, null);
  await f.controller.refresh(); f.flushTimers(); f.primary.scrollTop = 71; f.controller.sync.editorScrolled(); assert.equal(f.preview.scrollTop, 71);
  f.flushTimers(); f.preview.scrollTop = 93; f.controller.sync.previewScrolled(); assert.equal(f.primary.scrollTop, 93);
});
