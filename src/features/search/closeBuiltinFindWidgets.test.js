import test from 'node:test';
import assert from 'node:assert/strict';
import { closeBuiltinFindWidgets } from './closeBuiltinFindWidgets.js';
import { searchControllerFixture } from './searchControllerTestSupport.js';
import { searchPanelWindowAction } from './searchPanelKeyboard.js';

function fixture(t, { shared = false, primary = true, secondary = true, focused = 'primary', onClose } = {}) {
  const h = searchControllerFixture({ documents: [{ id: 'first', name: 'first.txt', text: 'alpha beta' },
    { id: 'second', name: 'second.txt', text: 'other text' }] }); t.after(h.dispose);
  h.split.open(shared ? 'first' : 'second'); h.split.onFocus(focused);
  const closed = [], states = {};
  for (const role of ['primary', 'secondary']) {
    const editor = h.split.reference(role).current, focus = editor.focus;
    editor.focus = () => { focus(); h.split.onFocus(role); };
    const state = states[role] = { isRevealed: role === 'primary' ? primary : secondary };
    const find = { getState: () => state, closeFindWidget() {
      closed.push(role); state.isRevealed = false; onClose?.(role, h); editor.focus();
    } };
    editor.getContribution = id => { assert.equal(id, 'editor.contrib.findController'); return find; };
  }
  h.controller.prepareOpen = target => closeBuiltinFindWidgets({ session: h.session, split: h.split, target });
  return { ...h, closed, states };
}

test('custom search closes both visible widgets, preserves primary selection/model/undo and leaves primary as its target', t => {
  const h = fixture(t), selection = { startLineNumber: 1, startColumn: 2, endLineNumber: 1, endColumn: 5 };
  h.primary.setSelection(selection); const model = h.primary.getModel(), version = model.getVersionId();
  assert.equal(h.controller.openSearch(), true); assert.deepEqual(h.closed, ['secondary', 'primary']);
  assert.equal(h.states.primary.isRevealed, false); assert.equal(h.states.secondary.isRevealed, false);
  assert.equal(h.controller.lease.target.role, 'primary'); assert.equal(h.split.focusedRole, 'primary');
  assert.equal(h.primary.getModel(), model); assert.equal(h.primary.getSelection(), selection); assert.equal(model.getVersionId(), version);
  assert.equal(model.getValue(), 'alpha beta'); assert.equal(model.canUndo(), false);
});

test('secondary and shared-model targets retain their original role despite synchronous focus/reconcile on each close', t => {
  for (const shared of [false, true]) {
    const h = fixture(t, { shared, focused: 'secondary' }), target = h.split.resolveTarget();
    assert.equal(h.controller.openSearch(), true); assert.deepEqual(h.closed, ['primary', 'secondary']);
    assert.equal(h.controller.lease.target.editor, target.editor); assert.equal(h.controller.lease.target.model, target.model);
    assert.equal(h.controller.lease.target.documentId, target.documentId); assert.equal(h.controller.lease.target.role, 'secondary');
    assert.equal(h.split.focusedRole, 'secondary');
  }
});

test('closing only an inactive visible widget restores the original target while hidden widgets are untouched', t => {
  const h = fixture(t, { primary: false }); const selection = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
  h.primary.setSelection(selection); assert.equal(h.controller.openSearch(), true);
  assert.deepEqual(h.closed, ['secondary']); assert.equal(h.split.focusedRole, 'primary'); assert.equal(h.primary.getSelection(), selection);
  const hidden = fixture(t, { primary: false, secondary: false }), primaryFocus = hidden.primary.focusCount, secondaryFocus = hidden.secondary.focusCount;
  assert.equal(hidden.controller.openSearch(), true); assert.deepEqual(hidden.closed, []);
  assert.equal(hidden.primary.focusCount, primaryFocus); assert.equal(hidden.secondary.focusCount, secondaryFocus);
});

test('captured model, document identity or editor ref changing during close prevents opening for a different target', t => {
  for (const change of ['model', 'entry', 'ref', 'disposed']) {
    const h = fixture(t, { onClose(role, owner) {
      if (role !== 'secondary') return;
      if (change === 'model') owner.primary.setModel(owner.session.getBuffer('second'));
      if (change === 'entry') owner.session.entries.set('first', { ...owner.session.entries.get('first') });
      if (change === 'ref') owner.split.primaryEditor.current = owner.secondary;
      if (change === 'disposed') owner.primary.isDisposed = () => true;
    } });
    assert.equal(h.controller.openSearch(), false, change); assert.equal(h.controller.getSnapshot().open, false, change);
    assert.deepEqual(h.closed, ['secondary'], change);
  }
});

test('stale or disposed input target never closes any widget or focuses an editor', t => {
  const h = fixture(t), target = { ...h.split.resolveTarget() };
  h.split.primaryEditor.current = null;
  assert.equal(closeBuiltinFindWidgets({ session: h.session, split: h.split, target }), false); assert.deepEqual(h.closed, []);
  h.split.primaryEditor.current = h.primary; h.primary.isDisposed = () => true;
  assert.equal(closeBuiltinFindWidgets({ session: h.session, split: h.split, target }), false); assert.deepEqual(h.closed, []);
});

test('Escape can close the custom panel after built-ins close without removing modal, menu, suggest or IME barriers', t => {
  const h = fixture(t), panel = { ownerDocument: {
    querySelectorAll(selector) {
      if (selector === 'dialog[open]') return [panel];
      return Object.values(h.states).some(state => state.isRevealed) ? [{ getBoundingClientRect: () => ({ width: 100, height: 40 }) }] : [];
    }, defaultView: { getComputedStyle: () => ({ visibility: 'visible' }) },
  } };
  assert.equal(searchPanelWindowAction({ key: 'Escape' }, panel, 'Linux'), null);
  assert.equal(h.controller.openSearch(), true);
  assert.equal(searchPanelWindowAction({ key: 'Escape' }, panel, 'Linux'), 'closePanel');
  assert.equal(searchPanelWindowAction({ key: 'Escape', isComposing: true }, panel, 'Linux'), null);
  assert.equal(searchPanelWindowAction({ key: 'Escape', keyCode: 229 }, panel, 'Linux'), null);
  h.controller.closePanel(); assert.equal(h.controller.getSnapshot().open, false);
});
