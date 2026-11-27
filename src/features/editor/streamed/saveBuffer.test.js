import test from 'node:test';
import assert from 'node:assert/strict';
import { saveBuffer, snapshotText } from './saveBuffer.js';

function snapshot(parts) { let index = 0; return { read: () => parts[index++] ?? null }; }

test('serialization preserves a split scalar and a CRLF split at the actual chunk boundary', () => {
  const prefix = 'a'.repeat(2 * 1024 * 1024 - 1);
  const parts = [prefix + '\r', '\n好\ud83d', '\ude00\r最后一行'];
  assert.equal([...snapshotText(snapshot(parts), 'CRLF')].join(''), prefix + '\r\n好😀\r\n最后一行');
});

test('an edited file uses its captured snapshot and a failed chunk aborts the temporary write', async () => {
  let ended;
  const platform = { beginStreamSave: async () => 'token', appendStreamSave: async () => { throw Error('full'); },
    finishStreamSave: async request => { ended = request; } };
  const entry = { metadata: { dirty: true, encoding: 'utf-8', eol: 'LF' },
    buffer: { createSnapshot: () => snapshot(['original']), getValue() { assert.fail('full text read'); } } };
  await assert.rejects(saveBuffer(platform, { encoding: 'utf-8' }, entry), /full/);
  assert.equal(ended.commit, false);
});

test('clean Save As preserves original bytes without requesting model text', async () => {
  let begin;
  const platform = { beginStreamSave: async request => { begin = request; return 't'; },
    finishStreamSave: async ({ chunks }) => { assert.equal(chunks, 0); return 'saved'; } };
  const entry = { metadata: { path: '/log', streamBytes: 20_000_000, dirty: false, encoding: 'gbk' }, buffer: {} };
  assert.equal(await saveBuffer(platform, { encoding: 'gbk', saveAs: true }, entry), 'saved');
  assert.equal(begin.copyOriginal, true);
});
