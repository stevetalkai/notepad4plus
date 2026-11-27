import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptActionFixture } from '../scripts/scriptAppActionsTestSupport.js';
import { desktopEventsFixture } from '../../platform/desktopEventsTestSupport.js';
import { shortcutCases } from './shortcutTestCases.js';

function fixture() {
  const reached = [], errors = [], hit = id => () => reached.push(id);
  const f = scriptActionFixture('body', {
    appearance: { fontSize: 14, tabSize: 4 },
    show: async dialog => { if (dialog.type === 'error') errors.push(dialog); else reached.push(dialog.type); return 'cancel'; },
    focus: { select: mode => { if (mode === 'zen') reached.push('zen-mode'); } },
    update: values => { if (values.fontSize != null) reached.push(`font:${values.fontSize}`); },
    workspace: { capture: () => ({ root: 'test' }) },
    exportActions: { handle: async id => { if (id !== 'print') return false; reached.push('print'); return true; } },
  });
  const { session, split, comparison, annotations, search, folderSearch, scripts } = f.props;
  f.field.tagName = 'DIV'; // The body editor is focused, not the readonly report textarea.
  session.newDocumentWithCapacity = hit('new'); session.open = async () => { reached.push('open'); return { errors: [], opened: true }; };
  session.save = async (_id, options) => reached.push(options?.saveAs ? 'save-as' : 'save');
  session.close = hit('close'); session.reopenClosed = hit('reopen');
  comparison.close = () => {}; split.focus = () => {};
  annotations.handleAction = hit('annotation');
  search.controller.openSearch = hit('search'); folderSearch.store.requestFocus = hit('workspace-search');
  scripts.actions.runShortcut = number => reached.push(`script-slot-${number}`);
  const editor = split.resolveTarget().editor;
  editor.trigger = (_source, id) => reached.push(id);
  editor.getAction = id => ({ isSupported: () => true, run: hit(id) });
  editor.setSelection = hit('select-all'); editor.getPosition = () => ({ lineNumber: 1, column: 1 });
  editor.pushUndoStop = () => {}; editor.executeEdits = hit('duplicate-line');
  editor.setPosition = () => {}; editor.revealPositionInCenterIfOutsideViewport = () => {};
  f.model.getFullModelRange = () => ({}); f.model.getLineContent = () => 'line'; f.model.getLineCount = () => 1;
  f.model.getLineMaxColumn = () => 5; f.model.getLanguageId = () => 'cpp'; f.model.getEOL = () => '\n';
  session.entries.get('body').metadata.name = 'shortcuts.cpp';
  return { ...f, reached, errors };
}

const editorActions = new Map([
  ['delete-line', 'editor.action.deleteLines'], ['move-line-up', 'editor.action.moveLinesUpAction'],
  ['move-line-down', 'editor.action.moveLinesDownAction'], ['join-lines', 'editor.action.joinLines'],
  ['comment', 'editor.action.commentLine'], ['goto-line', 'editor.action.gotoLine'], ['goto-symbol', 'editor.action.quickOutline'],
]);

for (const [id] of shortcutCases) {
  test(`native ${id} event reaches the real application command dispatcher`, async () => {
    const f = fixture(), events = await desktopEventsFixture('MacIntel', true, f.action);
    try {
      await events.menu(id);
      assert.deepEqual(f.errors, [], id);
      if (['cut', 'copy', 'paste'].includes(id)) assert.deepEqual(f.calls.bodyClipboard, [id]);
      else if (id === 'quit') { assert.equal(f.calls.prepareQuit, 1); assert.equal(f.calls.destroy, 1); }
      else {
        const expected = editorActions.get(id) ?? (['find', 'replace'].includes(id) ? 'search'
          : ['toggle-bookmark', 'next-bookmark', 'previous-bookmark', 'bookmarks'].includes(id) ? 'annotation'
          : ({ 'font-increase': 'font:15', 'font-decrease': 'font:13', 'font-reset': 'font:14' })[id] ?? id);
        assert.deepEqual(f.reached, [expected], id);
      }
      assert.equal(f.isBusy(), false);
    } finally { events.close(); }
  });
}

test('all nine script shortcut numbers reach the controller once', async () => {
  const f = fixture();
  for (let number = 1; number <= 9; number++) await f.action(`script-slot-${number}`);
  assert.deepEqual(f.reached, Array.from({ length: 9 }, (_, index) => `script-slot-${index + 1}`));
  assert.deepEqual(f.errors, []);
});
