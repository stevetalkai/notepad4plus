import test from 'node:test';
import assert from 'node:assert/strict';
import { StatusMessageHistoryStore } from './StatusMessageHistoryStore.js';

test('keeps 100 newest messages and ignores blank or consecutive repeated messages', () => {
  let time = 0; const history = new StatusMessageHistoryStore({ now: () => ++time });
  assert.equal(history.record('  '), false);
  for (let i = 0; i < 105; i++) { history.record(`message ${i}`); assert.equal(history.record(`message ${i}`), false); }
  const entries = history.getSnapshot().entries;
  assert.equal(entries.length, 100); assert.equal(entries[0].text, 'message 104'); assert.equal(entries.at(-1).text, 'message 5');
  assert.ok(entries[0].time > entries[1].time);
});
test('clearing history retains the current full message and allows a later repeat to be recorded', () => {
  const history = new StatusMessageHistoryStore(), message = '长消息\n' + '🙂'.repeat(1000);
  history.record(message); history.clear();
  assert.equal(history.getSnapshot().lastMessage, message); assert.equal(history.getSnapshot().entries.length, 0);
  assert.equal(history.record(message), true); assert.equal(history.getSnapshot().entries[0].text, message);
});
