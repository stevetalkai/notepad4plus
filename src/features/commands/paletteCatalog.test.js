import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPaletteCommands } from './paletteCatalog.js';

function setup() {
  const model = { isDisposed: () => false, performanceLarge: false, getValueLength: () => 10,
    getLineCount: () => 1, getLanguageId: () => 'plaintext' };
  const main = { metadata: { id: 'main', pinned: false, path: null } };
  const secondary = { metadata: { id: 'secondary', path: '/secondary.txt', readOnly: true } };
  const editor = { getAction: () => ({ isSupported: () => true }), getModel: () => model };
  const session = { activeId: 'main', entries: new Map([['main', main], ['secondary', secondary]]),
    saves: new Set(), diskReads: new Set(), getSnapshot: () => ({ canReopen: false }) };
  const context = { session, split: { secondaryId: 'secondary' }, target: { documentId: 'secondary', model, editor }, comparison: null, shortcut: 'Ctrl+' };
  const get = id => buildPaletteCommands(context).find(command => command.id === id);
  return { context, session, model, main, secondary, editor, get };
}

test('empty workspace keeps global actions available and document actions visible with explanations', () => {
  const { context, session, get } = setup();
  session.entries.clear(); session.activeId = null;
  context.target = { documentId: null, model: null, editor: null };
  for (const id of ['new', 'open', 'settings', 'about', 'keyboard-shortcuts', 'recent', 'snippets-settings', 'zen-mode', 'minimal-mode']) assert.equal(get(id).available, true, id);
  for (const id of ['save', 'close', 'undo', 'bookmarks', 'file-info']) {
    assert.equal(get(id).available, false, id); assert.ok(get(id).unavailableReason, id);
  }
});
test('file operations follow primary or focused ownership and busy documents give concrete reasons', () => {
  const { session, secondary, get } = setup();
  assert.equal(get('save').available, true);
  assert.equal(get('history').available, false);
  assert.equal(get('file-info').available, true);
  session.saves.add('secondary');
  assert.equal(get('save').available, false);
  assert.equal(get('copy').available, false);
  assert.equal(get('file-info').available, true);
  session.saves.clear(); secondary.metadata.saving = true;
  assert.equal(get('save-as').available, false);
});
test('comparison cannot address hidden document editors, while file info and layout modes remain available', () => {
  const { context, get } = setup(); context.comparison = {};
  for (const id of ['copy', 'paste', 'undo', 'next-bookmark', 'bookmarks', 'minimap']) assert.equal(get(id).available, false, id);
  for (const id of ['file-info', 'zen-mode', 'normal-mode', 'settings']) assert.equal(get(id).available, true, id);
});
test('disk read-only allows memory editing; preview read-only, unsupported language and large folding each reject their own actions', () => {
  const { secondary, editor, model, get } = setup();
  assert.equal(get('paste').available, true);
  secondary.metadata.readOnlyInEditor = true;
  assert.equal(get('paste').available, false); assert.equal(get('copy').available, true);
  secondary.metadata.readOnlyInEditor = false;
  editor.getAction = () => ({ isSupported: () => false });
  assert.equal(get('format').available, false); assert.equal(get('undo').available, true);
  model.performanceLarge = true;
  assert.equal(get('fold-all').available, false);
  assert.notEqual(get('fold-all').unavailableReason, get('format').unavailableReason);
});
test('closed tab, pinned primary and missing secondary conditions remain visible but cannot run', () => {
  const { main, context, get } = setup(); main.metadata.pinned = true;
  assert.equal(get('close').available, false);
  assert.equal(get('reopen').available, false);
  context.split.secondaryId = null;
  assert.equal(get('split-swap').available, false);
  assert.equal(get('compare-secondary').available, false);
});
test('zen mode describes the runtime platform shortcut', () => {
  const { context, get } = setup();
  assert.match(get('zen-mode').subtitle, /Ctrl\+Shift\+K/);
  assert.doesNotMatch(get('zen-mode').subtitle, /Cmd\+Shift\+K/);
  context.shortcut = '⌘';
  assert.match(get('zen-mode').subtitle, /Cmd\+Shift\+K/);
});
test('quick open does not require a workspace, and file history explains its own endpoints', () => {
  const { context, session, get } = setup();
  session.entries.clear(); session.activeId = null;
  context.target = { documentId: null, model: null, editor: null };
  assert.equal(get('quick-open').available, true);
  assert.equal(get('quick-open').shortcut, 'Ctrl+P');
  assert.match(get('quick-open').subtitle, /Ctrl\+P/);
  for (const id of ['navigate-back', 'navigate-forward']) {
    assert.equal(get(id).available, false);
    assert.ok(get(id).unavailableReason);
  }
  session.getSnapshot = () => ({ canNavigateBack: true, canNavigateForward: false });
  assert.equal(get('navigate-back').available, true);
  assert.equal(get('navigate-forward').available, false);
  context.shortcut = '⌘';
  assert.equal(get('quick-open').shortcut, '⌘P');
  session.restoring = true;
  assert.equal(get('quick-open').available, false);
  assert.equal(get('navigate-back').available, false);
});
test('re-evaluating the captured targets updates save status and saved comparison availability', () => {
  const { session, main, get } = setup();
  assert.equal(get('save').available, true);
  session.saves.add('secondary');
  assert.equal(get('save').available, false);
  session.saves.clear();
  assert.equal(get('save').available, true);
  assert.equal(get('compare-saved').available, false);
  main.metadata.dirty = true;
  assert.equal(get('compare-saved').available, true);
});

test('folder opening works without documents; close and refresh depend on a current usable root', () => {
  const { context, session, get } = setup();
  session.entries.clear(); session.activeId = null;
  context.target = { documentId: null, model: null, editor: null };
  const state = { root: null, picking: false, closing: false };
  context.workspace = { getSnapshot: () => state };
  assert.equal(get('open-folder').available, true);
  for (const id of ['close-workspace', 'refresh-workspace']) {
    assert.equal(get(id).available, false);
    assert.ok(get(id).unavailableReason);
  }
  state.root = { id: 'selected' };
  assert.equal(get('close-workspace').available, true);
  assert.equal(get('refresh-workspace').available, true);
  state.closing = true;
  for (const id of ['open-folder', 'close-workspace', 'refresh-workspace']) assert.equal(get(id).available, false, id);
});

test('workspace filename lookup needs a root and revealing a tab needs its saved primary path', () => {
  const { context, main, secondary, get } = setup();
  const state = { root: null, records: { recent: [], favorites: [] } };
  context.workspace = { getSnapshot: () => state };
  assert.equal(get('workspace-locator').available, false);
  state.root = { id: 'root' };
  assert.equal(get('workspace-locator').available, true);
  assert.equal(get('reveal-workspace-document').available, false);
  // A secondary saved tab must not supply the path for an unsaved primary tab.
  assert.ok(secondary.metadata.path);
  main.metadata.path = '/root/main.txt';
  assert.equal(get('reveal-workspace-document').available, true);
  state.closing = true;
  assert.equal(get('workspace-locator').available, false);
  assert.equal(get('reveal-workspace-document').available, false);
});

test('folder records remain available without documents and while startup restoration can be cancelled', () => {
  const { context, session, get } = setup();
  session.entries.clear(); session.activeId = null;
  context.target = { documentId: null, model: null, editor: null };
  const state = { root: null, restoring: true, records: { recent: [], favorites: [] } };
  context.workspace = { getSnapshot: () => state };
  assert.equal(get('workspace-records').available, true);
  assert.equal(get('open-folder').available, true);
  assert.equal(get('toggle-workspace-favorite').available, false);
  assert.equal(get('clear-recent-workspaces').available, false);
  state.root = { id: 'session-1', recordId: 'stable-1', path: '/generated/a' };
  state.records = { recent: [{ id: 'stable-1' }], favorites: [{ id: 'stable-1', path: '/generated/a' }] };
  assert.equal(get('toggle-workspace-favorite').available, true);
  assert.equal(get('clear-recent-workspaces').available, true);
  const favoriteLabel = get('toggle-workspace-favorite').label;
  state.records.favorites = [];
  assert.notEqual(get('toggle-workspace-favorite').label, favoriteLabel);
  state.recordsBusy = true;
  assert.equal(get('toggle-workspace-favorite').available, false);
  assert.equal(get('clear-recent-workspaces').available, false);
  assert.equal(get('workspace-records').available, true);
  state.openingSaved = true;
  for (const id of ['open-folder', 'close-workspace', 'refresh-workspace']) assert.equal(get(id).available, false, id);
});

test('new workspace file targets the root without needing a saved tab or adding a shortcut', () => {
  const { context, session, get } = setup();
  session.entries.clear(); session.activeId = null;
  context.target = { documentId: null, model: null, editor: null };
  const state = { root: null };
  context.workspace = { getSnapshot: () => state };
  assert.equal(get('workspace-create-file').available, false);
  assert.ok(get('workspace-create-file').unavailableReason);
  state.root = { id: 'root' };
  const command = get('workspace-create-file');
  assert.equal(command.available, true);
  assert.equal(command.group, 'file');
  assert.ok(command.subtitle);
  assert.equal(command.shortcut, undefined);
  for (const flag of ['picking', 'openingSaved', 'closing']) {
    state[flag] = true;
    assert.equal(get('workspace-create-file').available, false, flag);
    state[flag] = false;
  }
});

test('directory content search can choose a root but works without documents or a focused editor', () => {
  const { context, session, get } = setup();
  session.entries.clear(); session.activeId = null;
  context.target = { documentId: null, model: null, editor: null };
  const state = { root: null };
  context.workspace = { getSnapshot: () => state };
  assert.equal(get('workspace-search').available, true);
  state.root = { id: 'root' };
  const command = get('workspace-search');
  assert.equal(command.available, true);
  assert.equal(command.group, 'file');
  assert.equal(command.shortcut, 'Ctrl+⇧F');
  assert.ok(command.keywords.includes('content'));
  context.shortcut = '⌘';
  assert.equal(get('workspace-search').shortcut, '⌘⇧F');
  for (const flag of ['picking', 'openingSaved', 'closing']) {
    state[flag] = true;
    assert.equal(get('workspace-search').available, false, flag);
    assert.ok(get('workspace-search').unavailableReason);
    state[flag] = false;
  }
  session.restoring = true;
  assert.equal(get('workspace-search').available, false);
  session.restoring = false; session.disposed = true;
  assert.equal(get('workspace-search').available, false);
});

test('JSON and YAML preview use primary even with secondary focus; comparison and large primary cannot open them', () => {
  const { main, secondary, context, get } = setup();
  const primaryModel = { isDisposed: () => false, getLanguageId: () => 'json', getValueLength: () => 10, getLineCount: () => 1 };
  main.buffer = primaryModel; main.metadata.name = 'primary.json';
  secondary.buffer = context.target.model; secondary.metadata.name = 'secondary.txt';
  assert.equal(get('preview').available, true);
  main.metadata.name = 'primary.yaml'; primaryModel.getLanguageId = () => 'yaml';
  assert.equal(get('preview').available, true);
  main.metadata.name = 'primary.yml'; assert.equal(get('preview').available, true);
  context.comparison = {}; assert.equal(get('preview').available, false);
  context.comparison = null; primaryModel.performanceLarge = true; assert.equal(get('preview').available, false);
  primaryModel.performanceLarge = false; main.metadata.name = 'primary.txt'; primaryModel.getLanguageId = () => 'plaintext';
  secondary.metadata.name = 'secondary.yaml'; secondary.buffer.getLanguageId = () => 'yaml';
  assert.equal(get('preview').available, false);
});

test('actual JSON formatting can be available without a Monaco format action; readonly and comparison still reject it', () => {
  const { context, editor, secondary, get } = setup();
  Object.assign(context.target.model, { getLanguageId: () => 'json', getValueLength: () => 10, getLineCount: () => 1 });
  editor.getAction = () => ({ isSupported: () => false });
  assert.equal(get('format').available, true);
  secondary.metadata.readOnlyInEditor = true; assert.equal(get('format').available, false);
  secondary.metadata.readOnlyInEditor = false; context.comparison = {}; assert.equal(get('format').available, false);
});
