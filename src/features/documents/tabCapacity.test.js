import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TABS } from './DocumentSession.js';
import { setup } from './documentTestSupport.js';

function full(overrides) {
  const fixture = setup(overrides);
  while (fixture.session.entries.size < MAX_TABS) fixture.session.newDocument();
  return { ...fixture, ids: [...fixture.session.entries.keys()] };
}

test('the 101st new tab closes the first clean unfixed tab in tab order and remembers it', async t => {
  const f = full(); t.after(() => f.session.dispose());
  f.session.togglePin(f.ids[0]);
  f.session.getBuffer(f.ids[1]).setValue('未保存内容');
  f.session.moveDocument(f.ids[4], 2);
  const created = await f.session.newDocumentWithCapacity();
  assert.equal(MAX_TABS, 100);
  assert.equal(f.session.entries.size, 100);
  assert.equal(f.session.activeId, created);
  assert.equal(f.session.entries.has(f.ids[4]), false);
  assert.deepEqual(f.released, [f.ids[4]]);
  assert.equal(f.session.closed.at(-1).id, f.ids[4]);
  assert.equal(f.session.getBuffer(f.ids[1]).getValue(), '未保存内容');
  assert.equal(f.session.entries.get(f.ids[0]).metadata.pinned, true);
});

test('opening multiple native replies at capacity replaces old tabs one by one and retains 100', async t => {
  const f = full(); t.after(() => f.session.dispose());
  const files = [0, 1, 2].map(index => ({ id: `disk-${index}`, name: `${index}.cpp`,
    path: `/generated/${index}.cpp`, text: `class Type${index} {};` }));
  assert.deepEqual(await f.session.acceptFiles(files), []);
  assert.deepEqual(f.released, f.ids.slice(0, 3));
  assert.equal(f.session.entries.size, 100);
  assert.equal(f.session.activeId, 'disk-2');
  for (const file of files) assert.equal(f.session.getBuffer(file.id).getValue(), file.text);
});

test('100 dirty or fixed tabs are preserved and only the rejected incoming handle is released', async t => {
  const f = full(); t.after(() => f.session.dispose());
  f.ids.forEach((id, index) => {
    if (index % 2) f.session.togglePin(id);
    else f.session.getBuffer(id).setValue(`未保存 ${index}`);
  });
  const models = f.ids.map(id => f.session.getBuffer(id));
  const active = f.session.activeId;
  await assert.rejects(f.session.newDocumentWithCapacity(), error => error.code === 'tabLimit');
  assert.deepEqual(await f.session.acceptFiles([{ id: 'incoming', name: 'new.txt', path: '/new.txt', text: '' }]),
    [{ code: 'tabLimit', detail: 'new.txt' }]);
  assert.deepEqual(f.released, ['incoming']);
  assert.equal(f.session.activeId, active);
  assert.deepEqual(f.ids.map(id => f.session.getBuffer(id)), models);
  assert.equal(f.session.entries.size, 100);
});

test('reading or model construction failure does not close any existing tab', async t => {
  const f = full({ openDocuments: async () => ({ documents: [], errors: [{ code: 'encoding' }] }) });
  t.after(() => f.session.dispose());
  assert.deepEqual(await f.session.open(), { opened: false, errors: [{ code: 'encoding' }] });
  f.session.createBuffer = () => { throw new Error('model failure'); };
  await assert.rejects(f.session.acceptFiles([{ id: 'broken', name: 'broken.txt', path: '/broken.txt', text: '' }]), /model failure/);
  assert.deepEqual(f.released, ['broken']);
  assert.deepEqual([...f.session.entries.keys()], f.ids);
});

test('changing or fixing a candidate while annotations flush prevents that tab from closing', async t => {
  for (const change of ['edit', 'pin']) {
    const f = full(); t.after(() => f.session.dispose());
    let flushes = 0;
    f.session.flushBeforeAutomaticClose = async () => {
      if (flushes++ === 0) {
        if (change === 'edit') f.session.getBuffer(f.ids[0]).setValue('刚输入的内容');
        else f.session.togglePin(f.ids[0]);
      }
    };
    await f.session.newDocumentWithCapacity();
    assert.deepEqual(f.released, [f.ids[1]]);
    assert.ok(f.session.entries.has(f.ids[0]));
    if (change === 'edit') assert.equal(f.session.getBuffer(f.ids[0]).getValue(), '刚输入的内容');
  }
});

test('busy saves and disk reads are skipped when selecting an automatic close candidate', async t => {
  const f = full(); t.after(() => f.session.dispose());
  f.session.saves.set(f.ids[0], Promise.resolve());
  f.session.diskReads.add(f.ids[1]);
  await f.session.newDocumentWithCapacity();
  assert.deepEqual(f.released, [f.ids[2]]);
});

test('annotation flush or native release failure keeps existing models and rejects the new file', async t => {
  for (const stage of ['flush', 'release']) {
    const f = full(); t.after(() => f.session.dispose());
    const failure = { code: stage === 'flush' ? 'workspaceAnnotationsWrite' : 'state' };
    if (stage === 'flush') f.session.flushBeforeAutomaticClose = async () => { throw failure; };
    else f.platform.releaseDocument = async id => { if (id !== 'incoming') throw failure; f.released.push(id); };
    await assert.rejects(f.session.acceptFiles([{ id: 'incoming', name: 'new.txt', path: '/new.txt', text: '' }]), error => error === failure);
    assert.deepEqual([...f.session.entries.keys()], f.ids);
    assert.deepEqual(f.released, ['incoming']);
    assert.equal(f.session.closed.length, 0);
  }
});

test('concurrent openings serialize slot reuse and never exceed 100 visible tabs', async t => {
  const f = full(); t.after(() => f.session.dispose());
  let resume;
  const pending = new Promise(resolve => { resume = resolve; });
  f.session.flushBeforeAutomaticClose = () => pending;
  const counts = [];
  f.session.subscribe(() => counts.push(f.session.entries.size));
  const first = f.session.createDocument({ id: 'first', name: 'first.txt', text: '' });
  const second = f.session.createDocument({ id: 'second', name: 'second.txt', text: '' });
  resume();
  assert.deepEqual(await Promise.all([first, second]), ['first', 'second']);
  assert.deepEqual(f.released, f.ids.slice(0, 2));
  assert.equal(f.session.entries.size, 100);
  assert.ok(counts.every(count => count <= 100));
});

test('reopening at capacity retains the newly auto-closed tab in closed history', async t => {
  const f = full(); t.after(() => f.session.dispose());
  const closed = { id: 'old-closed', name: 'restored.txt', text: '已关闭的内容', savedText: '已关闭的内容' };
  f.session.closed.push(closed);
  assert.equal(await f.session.reopenClosed(), true);
  assert.equal(f.session.entries.size, 100);
  assert.equal(f.session.getBuffer(f.session.activeId).getValue(), closed.text);
  assert.equal(f.session.closed.length, 1);
  assert.equal(f.session.closed[0].id, f.ids[0]);
});

test('opening an already open file at capacity keeps its edits and does not evict a tab', async t => {
  const f = full(); t.after(() => f.session.dispose());
  f.session.getBuffer(f.id).setValue('继续保留');
  assert.deepEqual(await f.session.acceptFiles([{ id: f.id, name: 'old.txt', path: '/old.txt', text: '磁盘内容' }]), []);
  assert.deepEqual(f.released, []);
  assert.equal(f.session.getBuffer(f.id).getValue(), '继续保留');
  assert.equal(f.session.entries.size, 100);
});

test('editing or starting a disk read between close approval and annotation flush preserves the candidate', async t => {
  for (const change of ['edit', 'read']) {
    const f = full(); t.after(() => f.session.dispose());
    const approve = f.session.approveClose.bind(f.session);
    f.session.approveClose = async (id, decide) => {
      const approved = await approve(id, decide);
      if (id === f.ids[0]) {
        if (change === 'edit') f.session.getBuffer(id).setValue('批准关闭后输入的内容');
        else f.session.diskReads.add(id);
      }
      return approved;
    };
    await f.session.newDocumentWithCapacity();
    assert.deepEqual(f.released, [f.ids[1]]);
    assert.ok(f.session.entries.has(f.ids[0]));
    if (change === 'edit') assert.equal(f.session.getBuffer(f.ids[0]).getValue(), '批准关闭后输入的内容');
  }
});
