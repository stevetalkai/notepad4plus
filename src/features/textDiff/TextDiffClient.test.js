import test from 'node:test';
import assert from 'node:assert/strict';
import { TextDiffClient } from './TextDiffClient.js';

function fixture() {
  const workers = [];
  const client = new TextDiffClient({ createWorker() {
    const worker = { terminated: 0, postMessage(request) { this.request = request; },
      terminate() { this.terminated++; } };
    workers.push(worker); return worker;
  } });
  return { client, workers, reply: { rows: [], summary: { addedLines: 1 }, pairedRows: [] } };
}

test('passes exact texts and options to a worker and terminates it after one result', async () => {
  const f = fixture(), work = f.client.compute('a\r\n', 'b\r', { contextLineCount: 0 });
  assert.deepEqual(f.workers[0].request, { original: 'a\r\n', modified: 'b\r', options: { contextLineCount: 0 } });
  f.workers[0].onmessage({ data: f.reply });
  assert.equal(await work, f.reply); assert.equal(f.workers[0].terminated, 1);
  assert.equal(f.client.active, null); assert.equal(f.client.cancel(), false);
});

test('cancelling rejects promptly and ignores a late successful reply', async () => {
  const f = fixture(), work = f.client.compute('first', 'new');
  const rejected = assert.rejects(work, { code: 'scriptCancelled' });
  assert.equal(f.client.cancel(), true);
  f.workers[0].onmessage({ data: f.reply });
  await rejected; assert.equal(f.workers[0].terminated, 1); assert.equal(f.client.active, null);
});

test('a replacement comparison cancels the first worker and accepts only its own reply', async () => {
  const f = fixture(), first = f.client.compute('first', 'old');
  const rejected = assert.rejects(first, { code: 'scriptCancelled' });
  const second = f.client.compute('second', 'new');
  f.workers[0].onmessage({ data: f.reply });
  assert.equal(f.client.active.worker, f.workers[1]);
  const newer = { ...f.reply, summary: { addedLines: 2 } };
  f.workers[1].onmessage({ data: newer });
  assert.equal(await second, newer); await rejected;
});

test('disposal terminates active work, rejects it, and refuses further workers', async () => {
  const f = fixture(), work = f.client.compute('a', 'b');
  const rejected = assert.rejects(work, { code: 'scriptCancelled' });
  f.client.dispose(); await rejected;
  await assert.rejects(f.client.compute('c', 'd'), { code: 'scriptDiffFailed' });
  assert.equal(f.workers.length, 1); assert.equal(f.workers[0].terminated, 1);
});

for (const data of [null, {}, { error: 'scriptDiffFailed' }, { rows: [], summary: {} },
  { rows: 'bad', summary: {}, pairedRows: [] }]) {
  test(`malformed worker reply fails without leaving a running worker: ${JSON.stringify(data)}`, async () => {
    const f = fixture(), work = f.client.compute('a', 'b');
    const rejected = assert.rejects(work, { code: 'scriptDiffFailed' });
    f.workers[0].onmessage({ data }); await rejected;
    assert.equal(f.workers[0].terminated, 1); assert.equal(f.client.active, null);
  });
}

for (const eventName of ['onerror', 'onmessageerror']) {
  test(`worker ${eventName} fails and releases the worker`, async () => {
    const f = fixture(), work = f.client.compute('a', 'b');
    const rejected = assert.rejects(work, { code: 'scriptDiffFailed' });
    f.workers[0][eventName]({ preventDefault() {} }); await rejected;
    assert.equal(f.workers[0].terminated, 1); assert.equal(f.client.active, null);
  });
}

test('worker creation and postMessage failures reject without stranding the active record', async () => {
  const failed = new TextDiffClient({ createWorker() { throw Error('unavailable'); } });
  await assert.rejects(failed.compute('a', 'b'), { code: 'scriptDiffFailed' });
  assert.equal(failed.active, null);
  let terminated = 0;
  const post = new TextDiffClient({ createWorker: () => ({ terminate() { terminated++; }, postMessage() { throw Error('clone'); } }) });
  await assert.rejects(post.compute('a', 'b'), { code: 'scriptDiffFailed' });
  assert.equal(terminated, 1); assert.equal(post.active, null);
});
