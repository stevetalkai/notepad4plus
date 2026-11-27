import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './markdownPreviewTestSupport.js';

const LOCAL = 'markdown-image://localhost/context/local-token', REMOTE = 'https://example.com/a.png';
const sources = [{ reference: 'local-token', url: LOCAL, isLocal: true }, { reference: 'remote-token', url: REMOTE, isLocal: false }];

function setup(t, platform = {}) {
  const f = fixture(t, {
    onCopied: () => f.calls.push(['copied']),
    resources: { prepare: async request => ({ contextId: `context-${request.requestId}`, requestId: request.requestId, baseURL: null,
      imageURLs: {}, imageSources: sources, warnings: [], authorizationNeeded: false, cancelled: false }) },
    platform: {
      copyMarkdownPreviewImage: async request => { f.calls.push(['copyImage', request]); return { copied: true, width: 2, height: 3 }; },
      revealMarkdownPreviewImage: async request => { f.calls.push(['revealImage', request]); return { mode: 'selectionRequested' }; },
      ...platform,
    },
  });
  return f;
}
function image(url, loaded = true) {
  const node = { nodeType: 1, currentSrc: url, src: url, complete: loaded, naturalWidth: loaded ? 2 : 0, naturalHeight: loaded ? 3 : 0,
    closest: selector => (selector === 'img' ? node : null), contains: other => other === node };
  return node;
}
function event(target) {
  const result = { target, clientX: 10, clientY: 20, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} };
  return result;
}

test('preview blank space suppresses the source menu; outside targets are ignored', async t => {
  const f = setup(t); await f.controller.refresh();
  const blank = { nodeType: 1, closest: () => null, contains: () => false }; f.preview.append(blank);
  const inside = event(blank);
  assert.equal(f.controller.handleContextMenu(inside), true); assert.equal(inside.prevented, true);
  assert.equal(f.controller.getSnapshot().contextMenu, null);
  assert.equal(f.controller.handleContextMenu(event({ nodeType: 1, closest: () => null })), false);
});

test('selected preview text offers only copy text', async t => {
  const f = setup(t); await f.controller.refresh();
  const text = { nodeType: 1, closest: () => null, contains: () => false }; f.preview.append(text);
  f.preview.ownerDocument.getSelection = () => ({ isCollapsed: false, rangeCount: 1, anchorNode: text, focusNode: text, toString: () => ' chosen ' });
  f.controller.handleContextMenu(event(text));
  const menu = f.controller.getSnapshot().contextMenu;
  assert.equal(menu.selectedText, ' chosen '); assert.equal(menu.image, undefined);
  assert.equal(await f.controller.contextActions.copyText(menu), true);
  assert.deepEqual(f.calls.find(([name]) => name === 'copy')[1], { text: ' chosen ', columnBlockLineCount: null });
  assert.equal(f.controller.getSnapshot().contextMenu, null);
});

test('a loaded registered image is copied by opaque reference and a local image can be revealed', async t => {
  const f = setup(t); await f.controller.refresh();
  const local = image(LOCAL); f.preview.append(local);
  f.controller.handleContextMenu(event(local));
  const menu = f.controller.getSnapshot().contextMenu;
  assert.equal(menu.reference, 'local-token'); assert.equal(menu.local, true); assert.equal(menu.loaded, true);
  assert.equal(await f.controller.contextActions.copyImage(menu), true);
  const [, request] = f.calls.find(([name]) => name === 'copyImage');
  assert.deepEqual(request, { contextId: f.controller.assets.contextId, requestId: f.controller.assets.requestId,
    reference: 'local-token', renderedDataURL: null });
  assert.equal(f.calls.filter(([name]) => name === 'copied').length, 1);
  f.controller.handleContextMenu(event(local));
  assert.equal(await f.controller.contextActions.revealImage(f.controller.getSnapshot().contextMenu), true);
  assert.equal(f.calls.find(([name]) => name === 'revealImage')[1].reference, 'local-token');
  f.controller.handleContextMenu(event(local)); f.setBlocked(true);
  assert.equal(await f.controller.contextActions.revealImage(f.controller.getSnapshot().contextMenu), false);
});

test('remote images cannot be revealed; unregistered images and failed copies report the image error', async t => {
  const f = setup(t, { copyMarkdownPreviewImage: async () => { throw { code: 'markdownPreviewUnavailable' }; } });
  await f.controller.refresh();
  const remote = image(REMOTE); f.preview.append(remote);
  f.controller.handleContextMenu(event(remote));
  const menu = f.controller.getSnapshot().contextMenu;
  assert.equal(menu.local, false); assert.equal(await f.controller.contextActions.revealImage(menu), false);
  assert.equal(await f.controller.contextActions.copyImage(menu), false);
  assert.equal(f.controller.getSnapshot().imageCopyError.code, 'markdownPreviewUnavailable');
  const other = image('https://example.com/other.png'); f.preview.append(other);
  f.controller.handleContextMenu(event(other));
  assert.equal(f.controller.getSnapshot().contextMenu.reference, null);
  assert.equal(await f.controller.contextActions.copyImage(f.controller.getSnapshot().contextMenu), false);
});

test('a menu from an older render or an unloaded image does nothing', async t => {
  const f = setup(t); await f.controller.refresh();
  const pending = image(REMOTE, false); f.preview.append(pending);
  f.controller.handleContextMenu(event(pending));
  assert.equal(await f.controller.contextActions.copyImage(f.controller.getSnapshot().contextMenu), false);
  const loaded = image(REMOTE); f.preview.append(loaded);
  f.controller.handleContextMenu(event(loaded));
  const stale = f.controller.getSnapshot().contextMenu;
  await f.controller.refresh();
  assert.equal(f.controller.getSnapshot().contextMenu, null);
  assert.equal(await f.controller.contextActions.copyImage(stale), false);
  assert.equal(f.calls.some(([name]) => name === 'copyImage'), false);
});
