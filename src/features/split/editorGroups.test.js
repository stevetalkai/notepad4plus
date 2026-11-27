import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { SplitEditors } from './SplitEditors.js';
import { EDITOR_ROLES } from './editorGroups.js';
import { editorGroupShortcut } from './groupShortcuts.js';
import { scriptEditorTarget } from '../scripts/scriptEditorTarget.js';

function fixture() {
  const base = setup();
  const ids = [base.id, ...Array.from({ length: 3 }, () => base.session.newDocument())];
  base.session.activate(ids[0]);
  const split = new SplitEditors(base.session); split.connect();
  const editors = EDITOR_ROLES.map((role, index) => {
    let model = base.session.getBuffer(ids[index]);
    const editor = { getModel: () => model, setModel: value => { model = value; }, focus() {},
      detachDocument(value) { if (model === value) model = null; } };
    split.onReady(role, editor);
    return editor;
  });
  return { ...base, split, ids, editors };
}

test('four groups share document models and preserve the primary document while opening groups 2–4', () => {
  const f = fixture();
  for (let group = 2; group <= 4; group++) {
    assert.equal(f.split.openInGroup(f.ids[group - 1], group), true);
    f.editors[group - 1].setModel(f.session.getBuffer(f.ids[group - 1]));
  }
  assert.equal(f.split.layout, 'grid'); assert.equal(f.session.activeId, f.ids[0]);
  for (let i = 0; i < 4; i++) {
    assert.equal(f.split.onFocus(EDITOR_ROLES[i]), true);
    const target = f.split.resolveTarget();
    assert.equal(target.documentId, f.ids[i]); assert.equal(target.model, f.session.getBuffer(f.ids[i]));
    assert.equal(scriptEditorTarget(f.session, f.split).documentId, f.ids[i]);
  }
  f.split.dispose(); f.session.dispose();
});

test('swapping groups 3 and 4 retains their undo models and leaves group 1 unchanged', async () => {
  const f = fixture(); f.split.openInGroup(f.ids[2], 3); f.split.openInGroup(f.ids[3], 4);
  const first = f.session.getBuffer(f.ids[0]), third = f.session.getBuffer(f.ids[2]), fourth = f.session.getBuffer(f.ids[3]);
  third.setValue('group 3'); fourth.setValue('group 4');
  assert.equal(f.split.swapGroups(3, 4), true);
  assert.equal(f.split.tertiaryId, f.ids[3]); assert.equal(f.split.quaternaryId, f.ids[2]);
  assert.equal(f.session.getBuffer(f.ids[0]), first); assert.equal(third.getValue(), 'group 3'); assert.equal(fourth.getValue(), 'group 4');
  f.editors[2].setModel(fourth); f.editors[3].setModel(third); f.split.onFocus('tertiary');
  const saved = []; f.platform.saveDocument = async request => { saved.push(request); return { ...request, path: '/group4.txt' }; };
  await f.session.save(f.split.resolveTarget().documentId);
  assert.equal(saved[0].id, f.ids[3]); assert.equal(saved[0].text, 'group 4');
  f.split.dispose(); f.session.dispose();
});

test('automatic tab eviction at 100 tabs preserves every displayed group', async () => {
  const f = fixture();
  for (let i = 2; i <= 4; i++) f.split.openInGroup(f.ids[i - 1], i);
  while (f.session.entries.size < 100) f.session.newDocument();
  f.session.activate(f.ids[0]);
  await f.session.newDocumentWithCapacity();
  for (const id of f.ids) assert.ok(f.session.entries.has(id), `${id} is still displayed`);
  assert.equal(f.session.entries.size, 100);
  f.split.dispose(); f.session.dispose();
});

test('group shortcuts reject input-method confirmation and Windows AltGraph', () => {
  const mac = { ctrlKey: true, metaKey: true, code: 'Digit4', key: '4' };
  assert.equal(editorGroupShortcut(mac, 'MacIntel'), 'layout-grid');
  assert.equal(editorGroupShortcut({ ...mac, isComposing: true }, 'MacIntel'), null);
  const win = { ctrlKey: true, altKey: true, code: 'Digit3', key: '3' };
  assert.equal(editorGroupShortcut(win, 'Win32'), 'layout-rows');
  assert.equal(editorGroupShortcut({ ...win, getModifierState: key => key === 'AltGraph' }, 'Win32'), null);
});
