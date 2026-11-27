import test from 'node:test';
import assert from 'node:assert/strict';
import { DocumentSession } from '../documents/DocumentSession.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { annotationModel, editModel } from '../annotations/annotationTestSupport.js';
import { HTMLPreviewController } from './HTMLPreviewController.js';

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function fixture(t, platform) {
  const calls = [], timers = new Map();
  const session = new DocumentSession({ createBuffer: file => annotationModel(file.text, file.id), platform: {} });
  session.add({ id: 'page', name: 'page.html', text: '<p>one</p>', path: '/site/page.html' });
  session.add({ id: 'notes', name: 'notes.md', text: '# notes', path: '/site/notes.md' });
  session.getBuffer('page').requestedLanguage = 'html'; session.activate('page');
  const split = new SplitEditors(session); split.connect();
  const native = { openHTMLPreview: async request => { calls.push(['open', request]); return { contextId: `c${calls.length}`, url: 'html-preview://localhost/c/page.html' }; },
    updateHTMLPreview: async request => { calls.push(['update', request]); return { revision: calls.filter(([name]) => name === 'update').length }; },
    closeHTMLPreview: async request => { calls.push(['close', request]); }, ...platform };
  const controller = new HTMLPreviewController({ session, split: { controller: split }, platform: native,
    setTimer: fn => { const id = {}; timers.set(id, fn); return id; }, clearTimer: id => timers.delete(id) });
  controller.connect();
  t.after(() => { controller.dispose(); split.dispose(); session.dispose(); });
  const flush = async () => { const pending = [...timers.values()]; timers.clear(); pending.forEach(fn => fn()); await settle(); };
  return { session, controller, calls, flush };
}

test('an enabled HTML document gets a native page; updates reload it with a new revision', async t => {
  const f = fixture(t);
  assert.equal(f.controller.getSnapshot().enabled, false);
  f.controller.setEnabled(true); await settle();
  assert.deepEqual(f.calls[0], ['open', { documentId: 'page' }]);
  assert.equal(f.controller.getSnapshot().source, '<p>one</p>');
  f.controller.publishDocument('<p>one</p>'); await f.flush();
  assert.deepEqual(f.calls.at(-1), ['update', { contextId: 'c1', html: '<p>one</p>' }]);
  assert.equal(f.controller.getSnapshot().url, 'html-preview://localhost/c/page.html?v=1');
  editModel(f.session.getBuffer('page'), { startLineNumber: 1, startColumn: 4, endLineNumber: 1, endColumn: 7 }, 'two');
  await f.flush();
  assert.equal(f.controller.getSnapshot().source, '<p>two</p>');
  f.controller.publishDocument('<p>two</p>'); await f.flush();
  assert.equal(f.controller.getSnapshot().url.endsWith('?v=2'), true);
});

test('switching to another document or hiding the preview releases the native context', async t => {
  const f = fixture(t);
  f.controller.setEnabled(true); await settle();
  f.session.activate('notes'); f.controller.reconcile(); await settle();
  assert.deepEqual(f.calls.at(-1), ['close', { contextId: 'c1' }]);
  assert.equal(f.controller.getSnapshot().enabled, false);
  f.session.activate('page'); f.controller.reconcile(); await settle();
  f.controller.setEnabled(false); await settle();
  assert.equal(f.calls.filter(([name]) => name === 'close').length, 2);
});

test('browser development falls back to a sandboxed srcdoc', async t => {
  const f = fixture(t, { openHTMLPreview: () => Promise.reject({ code: 'desktopRequired' }) });
  f.controller.setEnabled(true); await settle();
  f.controller.publishDocument('<p>draft</p>'); await f.flush();
  assert.deepEqual([f.controller.getSnapshot().url, f.controller.getSnapshot().srcDoc], [null, '<p>draft</p>']);
});
