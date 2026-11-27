import test from 'node:test';
import assert from 'node:assert/strict';
import { TabDrag, tabDragDestination, tabDragIndicator, tabDragScrollDelta } from './TabDrag.js';
import { setup } from './documentTestSupport.js';

const framesFor = (ids, widths = ids.map(() => 100), scrollLeft = 0) => {
  let left = -scrollLeft;
  return new Map(ids.map((id, index) => {
    const frame = { left, width: widths[index], right: left + widths[index] };
    left = frame.right;
    return [id, frame];
  }));
};
const begin = (drag, id, frame, x = frame.left + frame.width / 2, scrollLeft = 0) => {
  drag.begin({ id, pointerId: 1, x, y: 10, frame, scrollLeft });
};

test('drag previews preserve document order, active ID, shared buffers and dirty text until one completed drop', () => {
  const { session, id, buffer } = setup();
  const second = session.newDocument();
  const third = session.newDocument();
  session.activate(second);
  buffer.setValue('unsaved text');
  const ids = [id, second, third];
  const frames = framesFor(ids);
  const drag = new TabDrag();
  begin(drag, id, frames.get(id));
  drag.move(170, 10);
  assert.equal(drag.preview(ids, frames, 0).index, 1);
  drag.move(290, 10);
  assert.equal(drag.preview(ids, frames, 0).index, 2);
  assert.deepEqual([...session.entries.keys()], ids);
  assert.equal(session.activeId, second);
  const target = drag.finish(ids, frames, 0);
  session.moveDocument(target.id, target.index);
  assert.deepEqual([...session.entries.keys()], [second, third, id]);
  assert.equal(session.activeId, second);
  assert.equal(session.getBuffer(id), buffer);
  assert.equal(buffer.getValue(), 'unsaved text');
  assert.equal(session.entries.get(id).metadata.dirty, true);
  assert.equal(drag.finish(ids, frames, 0), null);
});

test('movement below six pixels remains a click and vertical-only dragging does not change the order', () => {
  const ids = ['a', 'b', 'c'];
  const frames = framesFor(ids);
  const drag = new TabDrag();
  begin(drag, 'a', frames.get('a'));
  drag.move(55.9, 10);
  assert.equal(drag.preview(ids, frames, 0), null);
  assert.equal(drag.finish(ids, frames, 0), null);
  begin(drag, 'a', frames.get('a'));
  drag.move(50, 16);
  assert.equal(drag.preview(ids, frames, 0).index, 0);
  assert.equal(drag.finish(ids, frames, 0), null);
});

test('left and right grab positions use the dragged tab center rather than the mouse pointer', () => {
  const ids = ['a', 'b', 'c'];
  const frames = framesFor(ids);
  const drag = new TabDrag();
  begin(drag, 'a', frames.get('a'), 5);
  drag.move(105, 10);
  assert.equal(drag.preview(ids, frames, 0).index, 0); // Center equals b's midpoint.
  drag.move(106, 10);
  assert.equal(drag.preview(ids, frames, 0).centerX, 151);
  assert.deepEqual(drag.finish(ids, frames, 0), { id: 'a', index: 1 });
  begin(drag, 'a', frames.get('a'), 95);
  drag.move(196, 10);
  assert.equal(drag.preview(ids, frames, 0).centerX, 151);
  assert.deepEqual(drag.finish(ids, frames, 0), { id: 'a', index: 1 });
});

test('variable-width targets use their measured midpoint and the insertion indicator uses the next boundary', () => {
  const ids = ['a', 'b', 'c'];
  const frames = framesFor(ids, [130, 130, 260]);
  const drag = new TabDrag();
  begin(drag, 'a', frames.get('a'), 10);
  drag.move(207, 10);
  assert.deepEqual(drag.preview(ids, frames, 0), { id: 'a', index: 1, centerX: 262, offset: 197, indicatorX: 260 });
  assert.equal(tabDragDestination('a', ids, frames, -50), 0);
  assert.equal(tabDragIndicator('a', ids, frames, 0), 130);
  assert.equal(tabDragDestination('a', ids, frames, 1000), 2);
  assert.equal(tabDragIndicator('a', ids, frames, 2), 520);
});

test('automatic scrolling retains the initial grab offset and visual tab position', () => {
  const ids = ['a', 'b', 'c'];
  const initial = framesFor(ids, [130, 130, 130], 100);
  const drag = new TabDrag();
  begin(drag, 'b', initial.get('b'), 40, 100);
  drag.move(270, 10);
  const next = framesFor(ids, [130, 130, 130], 140);
  const preview = drag.preview(ids, next, 140);
  assert.equal(preview.offset, 270);
  assert.equal(next.get('b').left + preview.offset + 10, 270);
  assert.equal(preview.centerX, 325);
});

test('cancel discards every preview and cannot later commit a partial reorder', () => {
  const ids = ['a', 'b', 'c'];
  const frames = framesFor(ids);
  const drag = new TabDrag();
  begin(drag, 'a', frames.get('a'));
  drag.move(290, 10);
  assert.equal(drag.preview(ids, frames, 0).index, 2);
  drag.cancel();
  assert.equal(drag.preview(ids, frames, 0), null);
  assert.equal(drag.finish(ids, frames, 0), null);
  assert.deepEqual(ids, ['a', 'b', 'c']);
});

test('closing the source during a drag refuses a late drop without moving another document', () => {
  const { session, id } = setup();
  const second = session.newDocument();
  const third = session.newDocument();
  const ids = [id, second, third];
  const frames = framesFor(ids);
  const drag = new TabDrag();
  begin(drag, id, frames.get(id));
  drag.move(290, 10);
  session.remove(id);
  assert.equal(drag.finish([...session.entries.keys()], frames, 0), null);
  assert.deepEqual([...session.entries.keys()], [second, third]);
});

test('pinned tabs can reorder as in main while retaining their pin and close protection', () => {
  const { session, id } = setup();
  const second = session.newDocument();
  session.togglePin(id);
  const ids = [id, second];
  const frames = framesFor(ids);
  const drag = new TabDrag();
  begin(drag, id, frames.get(id));
  drag.move(190, 10);
  const target = drag.finish(ids, frames, 0);
  session.moveDocument(target.id, target.index);
  assert.deepEqual([...session.entries.keys()], [second, id]);
  assert.equal(session.entries.get(id).metadata.pinned, true);
});

test('insertion indicators handle missing frames without inventing positions', () => {
  const frames = new Map([['a', { left: 0, right: 100, width: 100 }], ['b', { left: 100, right: 200, width: 100 }]]);
  assert.equal(tabDragIndicator('a', ['a'], frames, 0), null);
  assert.equal(tabDragIndicator('a', ['a', 'b', 'c'], frames, 1), 200);
  assert.equal(tabDragIndicator('a', ['a', 'b', 'c'], frames, 2), 200);
  assert.equal(tabDragDestination('a', ['a', 'b', 'c'], frames, 1000), 1);
});

test('edge scrolling uses main 52-pixel boundary and 18-pixel step, stopping at content limits', () => {
  const viewport = { left: 100, right: 500, width: 400 };
  assert.equal(tabDragScrollDelta(151, viewport, 50, 1000), -18);
  assert.equal(tabDragScrollDelta(152, viewport, 50, 1000), 0);
  assert.equal(tabDragScrollDelta(449, viewport, 50, 1000), 18);
  assert.equal(tabDragScrollDelta(448, viewport, 50, 1000), 0);
  assert.equal(tabDragScrollDelta(80, viewport, 0, 1000), 0);
  assert.equal(tabDragScrollDelta(550, viewport, 600, 1000), 0);
  assert.equal(tabDragScrollDelta(550, { left: 0, right: 1, width: 1 }, 0, 1000), 0);
});
