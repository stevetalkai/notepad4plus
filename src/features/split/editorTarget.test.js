import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { resolveEditorTarget, isEditorTargetValid } from './editorTarget.js';

function context() {
  const { session, id } = setup();
  const second = session.newDocument();
  session.activate(id);
  return { session, id, second, secondaryId: second, focusedRole: 'secondary',
    primaryEditor: { current: { getModel: () => session.getBuffer(id) } },
    secondaryEditor: { current: { getModel: () => session.getBuffer(second) } } };
}

test('default editor commands use the secondary focus while explicit primary IDs stay primary', () => {
  const state = context();
  assert.equal(resolveEditorTarget(state).documentId, state.second);
  assert.equal(resolveEditorTarget(state).editor, state.secondaryEditor.current);
  assert.equal(resolveEditorTarget(state, state.id).editor, state.primaryEditor.current);
  state.focusedRole = 'primary';
  assert.equal(resolveEditorTarget(state).documentId, state.id);
});

test('explicit IDs shared by both panes prefer the last focused matching instance', () => {
  const state = context();
  state.secondaryId = state.id;
  state.secondaryEditor.current = { getModel: () => state.session.getBuffer(state.id) };
  assert.equal(resolveEditorTarget(state, state.id).editor, state.secondaryEditor.current);
  state.focusedRole = 'primary';
  assert.equal(resolveEditorTarget(state, state.id).editor, state.primaryEditor.current);
});

test('unshown explicit files retain their ID without gaining an unrelated editor', () => {
  const state = context();
  const third = state.session.newDocument();
  state.session.activate(state.id);
  const target = resolveEditorTarget(state, third);
  assert.equal(target.documentId, third);
  assert.equal(target.editor, null);
  assert.equal(isEditorTargetValid(state.session, target), false);
});

test('captured targets become invalid if the same ID now owns a different model', () => {
  const state = context();
  const target = resolveEditorTarget(state);
  assert.equal(isEditorTargetValid(state.session, target), true);
  const replacement = { getValue: () => '新模型' };
  state.session.entries.get(state.second).buffer = replacement;
  assert.equal(state.secondaryEditor.current.getModel(), replacement);
  assert.equal(isEditorTargetValid(state.session, target), false);
  assert.equal(isEditorTargetValid(state.session, resolveEditorTarget(state)), true);
});

test('closed, detached, disposed and restoring targets refuse edit commands', () => {
  const state = context();
  const target = resolveEditorTarget(state);
  state.session.restoring = true;
  assert.equal(isEditorTargetValid(state.session, target), false);
  state.session.restoring = false;
  target.model.isDisposed = () => true;
  assert.equal(isEditorTargetValid(state.session, target), false);
  target.model.isDisposed = () => false;
  state.secondaryEditor.current.getModel = () => null;
  assert.equal(isEditorTargetValid(state.session, target), false);
  state.session.remove(state.second);
  assert.equal(isEditorTargetValid(state.session, target), false);
});
