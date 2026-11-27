import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../documents/documentTestSupport.js';
import { SplitEditors } from './SplitEditors.js';

function harness(overrides) {
  const { session, id: first, platform } = setup(overrides);
  const second = session.newDocument();
  session.activate(first);
  const split = new SplitEditors(session);
  split.connect();
  const events = [];
  const createEditor = (role, model = null) => {
    let current = model;
    return {
      getModel: () => current,
      setModel: (next) => { current = next; },
      focus: () => { events.push(['focus', role]); split.onFocus(role); },
      detachDocument(model, { forget = false } = {}) {
        if (current === model) { events.push(['detach', role, model, forget]); current = null; }
        if (forget) this.forgetDocumentView(model);
      },
      forgetDocumentView: (model) => { events.push(['forget', role, model]); },
    };
  };
  const primary = createEditor('primary', session.getBuffer(first));
  const secondary = createEditor('secondary');
  split.onReady('primary', primary);
  split.onReady('secondary', secondary);
  return { session, first, second, split, primary, secondary, events, platform };
}

test('initial focus waits for restoration and then focuses the installed primary model once', () => {
  const { session, split, events } = harness();
  session.restoring = true;
  assert.equal(split.flushFocus(), false);
  assert.deepEqual(events, []);
  session.restoring = false;
  assert.equal(split.flushFocus(), true);
  assert.equal(split.flushFocus(), false);
  assert.deepEqual(events, [['focus', 'primary']]);
});

test('opening secondary shares the existing model and waits for its installation before focus', () => {
  const { session, first, second, split, secondary, events } = harness();
  const original = session.getBuffer(second);
  assert.equal(split.open(second), true);
  assert.equal(session.activeId, first);
  assert.equal(split.getSnapshot().created, true);
  assert.equal(split.getSnapshot().secondaryId, second);
  assert.equal(session.entries.size, 2);
  assert.equal(split.flushFocus(), false);
  secondary.setModel(original);
  assert.equal(split.flushFocus(), true);
  assert.equal(split.flushFocus(), false);
  assert.deepEqual(events, [['focus', 'secondary']]);
  assert.equal(split.resolveTarget().documentId, second);
  assert.equal(split.resolveTarget().model, original);
});

test('missing, read-only previews and restoring documents do not open or exchange a secondary pane', () => {
  const { session, first, second, split } = harness();
  assert.equal(split.open('missing'), false);
  const preview = session.add({ id: 'preview', name: 'preview.png', text: '', readOnlyInEditor: true });
  assert.equal(session.entries.get(preview).metadata.readOnlyInEditor, true);
  assert.equal(split.open(preview), false);
  session.activate(first);
  session.entries.get(second).metadata.readOnlyInEditor = true;
  assert.equal(split.open(second), false);
  session.entries.get(second).metadata.readOnlyInEditor = false;
  session.restoring = true;
  assert.equal(split.open(second), false);
  session.restoring = false;
  split.open(second);
  session.entries.get(first).metadata.readOnlyInEditor = true;
  assert.equal(split.swap(), false);
  assert.equal(session.activeId, first);
  assert.equal(split.secondaryId, second);
});

test('disk read-only text can open and exchange shared models without saving', () => {
  let saves = 0;
  const { session, first, second, split, primary, secondary } = harness({ saveDocument: async () => { saves += 1; } });
  const firstEntry = session.entries.get(first);
  const secondEntry = session.entries.get(second);
  firstEntry.metadata.readOnly = true;
  secondEntry.metadata.readOnly = true;
  firstEntry.metadata.path = '/readonly-first.txt';
  secondEntry.metadata.path = '/readonly-second.txt';
  assert.equal(firstEntry.metadata.readOnlyInEditor, false);
  assert.equal(secondEntry.metadata.readOnlyInEditor, false);
  secondEntry.buffer.setValue('磁盘只读文件仍允许在内存中编辑');
  assert.equal(split.open(second), true);
  secondary.setModel(secondEntry.buffer);
  split.flushFocus();
  assert.equal(split.swap(), true);
  primary.setModel(secondEntry.buffer);
  secondary.setModel(firstEntry.buffer);
  split.flushFocus();
  assert.equal(primary.getModel(), secondEntry.buffer);
  assert.equal(secondary.getModel(), firstEntry.buffer);
  assert.equal(split.open(second), true);
  secondary.setModel(secondEntry.buffer);
  split.flushFocus();
  assert.equal(primary.getModel(), secondary.getModel());
  assert.equal(primary.getModel().getValue(), '磁盘只读文件仍允许在内存中编辑');
  assert.equal(secondEntry.metadata.dirty, true);
  assert.equal(firstEntry.metadata.readOnly, true);
  assert.equal(secondEntry.metadata.readOnly, true);
  assert.equal(saves, 0);
});

test('switching primary tabs leaves the secondary document and body intact', () => {
  const { session, first, second, split, primary, secondary } = harness();
  split.open(first);
  secondary.setModel(session.getBuffer(first));
  session.getBuffer(first).setValue('共享正文');
  session.activate(second);
  assert.equal(split.secondaryId, first);
  assert.equal(secondary.getModel().getValue(), '共享正文');
  primary.setModel(session.getBuffer(second));
  split.flushFocus();
  assert.equal(split.focusedRole, 'primary');
  assert.equal(session.getSnapshot().documents.find((item) => item.id === first).dirty, true);
});

test('exchanging documents changes roles without copying text and finishes on primary', () => {
  const { session, first, second, split, primary, secondary, events } = harness();
  const firstModel = session.getBuffer(first);
  const secondModel = session.getBuffer(second);
  firstModel.setValue('主文档未保存');
  secondModel.setValue('副文档未保存');
  split.open(second);
  secondary.setModel(secondModel);
  split.flushFocus();
  events.length = 0;
  assert.equal(split.swap(), true);
  assert.equal(session.activeId, second);
  assert.equal(split.secondaryId, first);
  assert.equal(split.flushFocus(), false);
  primary.setModel(secondModel);
  secondary.setModel(firstModel);
  split.flushFocus();
  assert.deepEqual(events, [['focus', 'primary']]);
  assert.equal(firstModel.getValue(), '主文档未保存');
  assert.equal(secondModel.getValue(), '副文档未保存');
  assert.equal(session.getSnapshot().documents.every((item) => item.dirty), true);
});

test('both panes may show one document; exchange only restores primary focus', () => {
  const { session, first, split, primary, secondary, events } = harness();
  const model = session.getBuffer(first);
  split.open(first);
  secondary.setModel(model);
  split.flushFocus();
  assert.equal(primary.getModel(), secondary.getModel());
  model.setValue('同一份修改');
  assert.equal(primary.getModel().getValue(), '同一份修改');
  assert.equal(secondary.getModel().getValue(), '同一份修改');
  events.length = 0;
  split.swap();
  split.flushFocus();
  assert.equal(session.activeId, first);
  assert.equal(split.secondaryId, first);
  assert.deepEqual(events, [['focus', 'primary']]);
});

test('closing only secondary detaches its view and retains the dirty file and created editor', () => {
  const { session, second, split, secondary, events } = harness();
  const model = session.getBuffer(second);
  model.setValue('不能丢弃');
  split.open(second);
  secondary.setModel(model);
  split.flushFocus();
  events.length = 0;
  assert.equal(split.close(), true);
  assert.equal(split.close(), false);
  assert.equal(split.secondaryId, null);
  assert.equal(split.getSnapshot().created, true);
  assert.equal(session.getBuffer(second), model);
  assert.equal(session.entries.get(second).metadata.dirty, true);
  assert.equal(secondary.getModel(), null);
  assert.deepEqual(events, [['detach', 'secondary', model, false]]);
  split.open(second);
  assert.equal(split.secondaryId, second);
});

test('closing a shared file detaches both panes before model disposal exactly once', () => {
  const { session, first, split, primary, secondary, events } = harness();
  const model = session.getBuffer(first);
  split.open(first);
  secondary.setModel(model);
  const originalDispose = model.dispose;
  let disposals = 0;
  model.dispose = () => {
    assert.equal(primary.getModel(), null);
    assert.equal(secondary.getModel(), null);
    disposals += 1;
    events.push(['disposed']);
    originalDispose();
  };
  session.remove(first);
  session.remove(first);
  assert.equal(disposals, 1);
  assert.equal(split.secondaryId, null);
  assert.deepEqual(events.map((event) => event[0]), ['detach', 'forget', 'detach', 'forget', 'disposed']);
});

test('cancelling close or failing its save keeps secondary attached and dirty', async () => {
  const { session, second, split, secondary, events, platform } = harness();
  const model = session.getBuffer(second);
  model.setValue('需要保存');
  split.open(second);
  secondary.setModel(model);
  assert.equal(await session.close(second, async () => 'cancel'), false);
  platform.saveDocument = async () => { throw new Error('磁盘写入失败'); };
  await assert.rejects(session.close(second, async () => 'save'), /磁盘写入失败/);
  assert.equal(secondary.getModel(), model);
  assert.equal(split.secondaryId, second);
  assert.equal(session.entries.get(second).metadata.dirty, true);
  assert.deepEqual(events, []);
});

test('before-remove is synchronous, unsubscribable and cleared after session disposal', () => {
  const { session, first, second, split } = harness();
  const calls = [];
  const unsubscribe = session.subscribeBeforeRemove((id) => {
    assert.ok(session.getBuffer(id));
    calls.push(id);
  });
  unsubscribe();
  session.remove(first);
  assert.deepEqual(calls, []);
  session.subscribeBeforeRemove((id) => calls.push(id));
  session.dispose();
  session.dispose();
  assert.deepEqual(calls, [second]);
  assert.equal(session.beforeRemoveListeners.size, 0);
  assert.equal(session.listeners.size, 0);
  split.dispose();
  split.dispose();
  assert.equal(split.primaryEditor.current, null);
  assert.equal(split.secondaryEditor.current, null);
});

test('disconnect and reconnect do not add duplicate disposal listeners', () => {
  const { session, split } = harness();
  split.connect();
  assert.equal(session.beforeRemoveListeners.size, 1);
  split.disconnect();
  assert.equal(session.beforeRemoveListeners.size, 0);
  split.connect();
  split.connect();
  assert.equal(session.beforeRemoveListeners.size, 1);
  split.dispose();
  assert.equal(session.beforeRemoveListeners.size, 0);
});

test('annotation navigation waits for the correct installed model and clamps a stale line to the last line', () => {
  const { session, second, split, primary, events } = harness();
  const model = session.getBuffer(second);
  model.getLineCount = () => 4;
  primary.setPosition = position => events.push(['position', position]);
  primary.revealLineInCenter = line => events.push(['reveal', line]);
  session.activate(second);
  assert.equal(split.navigatePrimary(second, 999), true);
  assert.equal(split.flushFocus(), false);
  assert.deepEqual(events, []);
  primary.setModel(model);
  assert.equal(split.flushFocus(), true);
  assert.deepEqual(events, [['position', { lineNumber: 4, column: 1 }], ['reveal', 4], ['focus', 'primary']]);
  assert.equal(split.flushFocus(), false);
});

test('another tab or removal cancels pending annotation navigation instead of applying it to a different model', () => {
  for (const operation of ['switch', 'remove']) {
    const { session, first, second, split, primary, events } = harness();
    session.getBuffer(second).getLineCount = () => 5;
    primary.setPosition = () => { throw Error('stale navigation'); };
    primary.revealLineInCenter = () => { throw Error('stale navigation'); };
    session.activate(second); split.navigatePrimary(second, 2);
    if (operation === 'switch') session.activate(first);
    else session.remove(second);
    assert.equal(split.pendingNavigation, null);
    assert.equal(split.navigatePrimary('missing', 2), false);
    primary.setModel(session.getBuffer(session.activeId));
    split.flushFocus();
    assert.equal(events.some(event => event[0] === 'position'), false);
  }
});
