import test from 'node:test';
import assert from 'node:assert/strict';
import { componentHarness, fixtureEditor } from '../editor/editorLifecycleTestSupport.js';
import * as lifetime from '../editor/reactResourceLifetime.js';
import { DocumentSession } from '../documents/DocumentSession.js';
import { SplitEditors } from '../split/SplitEditors.js';
import { annotationModel } from '../annotations/annotationTestSupport.js';
import { EditorSearchController } from './EditorSearchController.js';
import { closeBuiltinFindWidgets } from './closeBuiltinFindWidgets.js';
import { searchPanelWindowAction } from './searchPanelKeyboard.js';

// Run both actual hook modules. Passing their public return values catches
// interface differences that fixtures using raw SplitEditors cannot detect.
async function fixture(t, { shared = false, visible = true, onClose } = {}) {
  const session = new DocumentSession({ createBuffer: file => annotationModel(file.text) });
  session.add({ id: 'first', name: 'first.txt', text: 'alpha beta' });
  session.add({ id: 'second', name: 'second.txt', text: 'other text' });
  session.activate('first');
  const splitHarness = await componentHarness('../split/useSplitEditors.js', {
    './SplitEditors.js': { SplitEditors }, '../editor/reactResourceLifetime.js': lifetime,
  });
  let split = splitHarness.render(splitHarness.exports.useSplitEditors, session);
  const primary = fixtureEditor(), secondary = fixtureEditor(), states = {}, closed = [];
  for (const [role, editor] of [['primary', primary], ['secondary', secondary]]) {
    const focus = editor.focus.bind(editor);
    editor.focus = () => { focus(); split.onFocus(role); };
    editor.deltaDecorations = (oldIds, decorations) => editor.getModel().deltaDecorations(oldIds, decorations);
    const state = states[role] = { isRevealed: visible };
    editor.getContribution = id => {
      assert.equal(id, 'editor.contrib.findController');
      return { getState: () => state, closeFindWidget() {
        closed.push(role); state.isRevealed = false;
        onClose?.(role, { session, split, primary, secondary }); editor.focus();
      } };
    };
  }
  primary.setModel(session.getBuffer('first')); split.onReady('primary', primary);
  split.open(shared ? 'first' : 'second');
  secondary.setModel(session.getBuffer(shared ? 'first' : 'second')); split.onReady('secondary', secondary);
  split.flushFocus(); primary.focus();
  split = splitHarness.render(splitHarness.exports.useSplitEditors, session);
  const searchHarness = await componentHarness('../search/useEditorSearch.js', {
    './EditorSearchController.js': { EditorSearchController },
    '../editor/reactResourceLifetime.js': lifetime,
    './closeBuiltinFindWidgets.js': { closeBuiltinFindWidgets },
  });
  const runtime = { current: { blocked: false } };
  const search = searchHarness.render(searchHarness.exports.useEditorSearch, { session, split, runtime, hasProAccess: false });
  t.after(async () => {
    searchHarness.unmount(); splitHarness.unmount();
    await Promise.resolve(); session.dispose();
  });
  const panel = { ownerDocument: {
    querySelectorAll(selector) {
      if (selector === 'dialog[open]') return [panel];
      return Object.values(states).some(state => state.isRevealed)
        ? [{ getBoundingClientRect: () => ({ width: 100, height: 40 }) }] : [];
    }, defaultView: { getComputedStyle: () => ({ visibility: 'visible' }) },
  } };
  return { session, split, search, primary, secondary, states, closed, panel };
}

test('actual split hook return opens custom search, closes both built-ins and permits Escape without changing text or undo', async t => {
  const h = await fixture(t), model = h.primary.getModel(), version = model.getVersionId();
  h.primary.setPosition({ lineNumber: 1, column: 4 });
  const selection = h.primary.getSelection();
  assert.equal(h.search.controller.openSearch(), true);
  assert.equal(h.search.controller.getSnapshot().open, true);
  assert.deepEqual(h.closed, ['secondary', 'primary']);
  assert.equal(h.states.primary.isRevealed, false); assert.equal(h.states.secondary.isRevealed, false);
  assert.equal(h.primary.getModel(), model); assert.deepEqual(h.primary.getSelection(), selection);
  assert.equal(model.getValue(), 'alpha beta'); assert.equal(model.getVersionId(), version); assert.equal(model.canUndo(), false);
  assert.equal(searchPanelWindowAction({ key: 'Escape' }, h.panel, 'Linux'), 'closePanel');
  h.search.controller.closePanel(); assert.equal(h.search.controller.getSnapshot().open, false);
});

test('actual search hook uses live secondary focus even while its split return snapshot still says primary', async t => {
  for (const shared of [false, true]) {
    const h = await fixture(t, { shared });
    assert.equal(h.split.focusedRole, 'primary');
    h.secondary.focus();
    // No React render has happened since focus changed: this snapshot is old.
    assert.equal(h.split.focusedRole, 'primary');
    const target = h.split.resolveTarget(); assert.equal(target.role, 'secondary');
    assert.equal(h.search.controller.openSearch(), true);
    assert.deepEqual(h.closed, ['primary', 'secondary']);
    assert.equal(h.search.controller.lease.target.editor, h.secondary);
    assert.equal(h.search.controller.lease.target.model, target.model);
    assert.equal(h.search.controller.lease.target.documentId, target.documentId);
    assert.equal(h.search.controller.lease.target.role, 'secondary');
    assert.equal(h.split.controller.focusedRole, 'secondary');
  }
});

test('ordinary toolbar search opens through both actual hooks when no built-in widget is visible', async t => {
  const h = await fixture(t, { visible: false });
  const primaryFocuses = h.primary.focuses, secondaryFocuses = h.secondary.focuses;
  assert.equal(h.search.controller.openSearch(), true); assert.deepEqual(h.closed, []);
  assert.equal(h.primary.focuses, primaryFocuses); assert.equal(h.secondary.focuses, secondaryFocuses);
});

test('actual hook preparation refuses a captured primary model that changes while closing the secondary widget', async t => {
  const h = await fixture(t, { onClose(role, owner) {
    if (role === 'secondary') owner.primary.setModel(owner.session.getBuffer('second'));
  } });
  assert.equal(h.search.controller.openSearch(), false);
  assert.equal(h.search.controller.getSnapshot().open, false);
  assert.deepEqual(h.closed, ['secondary']);
});
