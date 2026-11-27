import test from 'node:test';
import assert from 'node:assert/strict';
import { captureFileInfo, fileSizeDisplay, requestFileInfo } from './fileInfo.js';

const document = (overrides = {}) => ({ id: 'first', name: 'file.txt', path: '/file.txt', text: 'abc', encoding: 'utf-8', eol: 'LF', language: 'Plain Text', ...overrides });
const diskInfo = (overrides = {}) => ({ id: 'first', fileSizeBytes: 3, md5: '900150983cd24fb0d6963f7d28e17f72',
  sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  diskVersion: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', ...overrides });
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('line counts match Foundation newlines, including CRLF separated twice and empty zero', () => {
  assert.equal(captureFileInfo(document({ text: '' })).lines, 0);
  assert.equal(captureFileInfo(document({ text: 'abc' })).lines, 1);
  assert.equal(captureFileInfo(document({ text: 'a\r\nb' })).lines, 3);
  for (const newline of ['\r', '\n', '\v', '\f', '\u0085', '\u2028', '\u2029']) {
    assert.equal(captureFileInfo(document({ text: `a${newline}b` })).lines, 2);
  }
  assert.equal(captureFileInfo(document({ text: 'a\r\n' })).lines, 3);
});

test('character statistics use graphemes and whitespace words from captured raw text', () => {
  const result = captureFileInfo(document({ text: 'a\r\nb e\u0301 👨‍👩‍👧‍👦\u00a0中' }));
  assert.equal(result.words, 5);
  assert.equal(result.characters, 9);
  assert.equal(result.charactersNoSpaces, 5);
  assert.equal(result.lines, 3);
});

test('captured labels and statistics stay fixed after source object changes and do not retain full text', () => {
  const source = document();
  const result = captureFileInfo(source);
  source.name = 'changed';
  source.text = 'new text';
  assert.equal(result.name, 'file.txt');
  assert.equal(result.words, 1);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.hasOwn(result, 'text'), false);
});

test('file sizes retain main B, KB and MB thresholds without adding a GB branch', () => {
  for (const [bytes, expected] of [[null, '—'], [0, '0 B'], [1023, '1023 B'], [1024, '1.0 KB'],
    [1024 * 1024 - 1, '1024.0 KB'], [1024 * 1024, '1.00 MB'], [1024 ** 3, '1024.00 MB']]) {
    assert.equal(fileSizeDisplay(bytes), expected);
  }
});

test('untitled files expose memory statistics and never request disk information', async () => {
  const updates = [];
  requestFileInfo(document({ path: null }), { getFileInfo: () => assert.fail('untitled must not read disk') }, (value) => updates.push(value));
  await settle();
  assert.equal(updates.length, 1);
  assert.equal(updates[0].status, 'ready');
  assert.equal(updates[0].fileSizeBytes, null);
});

test('disk response updates only disk fields and preserves captured memory statistics and encoding', async () => {
  const updates = [];
  const source = document({ text: 'unsaved content', encoding: 'utf-16le', eol: 'CRLF' });
  requestFileInfo(source, { getFileInfo: async (id) => { assert.equal(id, 'first'); return diskInfo(); } }, (value) => updates.push(value));
  await settle();
  assert.equal(updates[0].status, 'loading');
  assert.equal(updates[1].status, 'ready');
  assert.equal(updates[1].characters, 15);
  assert.equal(updates[1].encoding, 'utf-16le');
  assert.equal(updates[1].eol, 'CRLF');
  assert.equal(updates[1].fileSizeBytes, 3);
  assert.equal(Object.isFrozen(updates[1]), true);
});

test('immediate dismissal prevents starting the queued native read', async () => {
  const updates = [];
  const cancel = requestFileInfo(document(), { getFileInfo: () => assert.fail('cancelled before request') }, (value) => updates.push(value));
  cancel();
  await settle();
  assert.equal(updates.length, 1);
});

test('dismissal discards a late successful result and late failure', async () => {
  for (const fail of [false, true]) {
    let resolve, reject;
    const updates = [];
    const cancel = requestFileInfo(document(), { getFileInfo: () => new Promise((yes, no) => { resolve = yes; reject = no; }) }, (value) => updates.push(value));
    await settle();
    cancel();
    if (fail) reject(new Error('file deleted')); else resolve(diskInfo());
    await settle();
    assert.equal(updates.length, 1);
  }
});

test('switching documents discards the old request without disturbing the new result', async () => {
  const updates = [];
  let resolveOld;
  const cancel = requestFileInfo(document(), { getFileInfo: () => new Promise((resolve) => { resolveOld = resolve; }) }, (value) => updates.push(value));
  await settle();
  cancel();
  requestFileInfo(document({ id: 'second', name: 'second.txt' }), { getFileInfo: async () => diskInfo({ id: 'second' }) }, (value) => updates.push(value));
  await settle();
  resolveOld(diskInfo());
  await settle();
  assert.equal(updates.at(-1).id, 'second');
  assert.equal(updates.at(-1).status, 'ready');
  assert.equal(updates.filter((value) => value.id === 'first').length, 1);
});

test('captured id is used even if the caller later mutates the document object', async () => {
  const source = document();
  const updates = [];
  requestFileInfo(source, { getFileInfo: async (id) => { assert.equal(id, 'first'); return diskInfo(); } }, (value) => updates.push(value));
  source.id = 'second';
  await settle();
  assert.equal(updates.at(-1).id, 'first');
  assert.equal(updates.at(-1).status, 'ready');
});

test('native failures and synchronous exceptions clear calculating state without fabricating disk values', async () => {
  for (const getFileInfo of [async () => { throw { code: 'io' }; }, () => { throw new Error('missing backend'); }]) {
    const updates = [];
    requestFileInfo(document(), { getFileInfo }, (value) => updates.push(value));
    await settle();
    assert.equal(updates.at(-1).status, 'failed');
    assert.equal(updates.at(-1).md5, null);
    assert.equal(updates.at(-1).fileSizeBytes, null);
    assert.equal(updates.at(-1).characters, 3);
  }
});

test('foreign ids, inconsistent hashes and invalid lengths are rejected', async () => {
  for (const result of [null, diskInfo({ id: 'other' }), diskInfo({ diskVersion: 'old' }), diskInfo({ md5: 'BAD' }),
    diskInfo({ sha256: 'bad' }), diskInfo({ md5: { toString: () => diskInfo().md5 } }),
    diskInfo({ fileSizeBytes: -1 }), diskInfo({ fileSizeBytes: 1.2 }),
    diskInfo({ fileSizeBytes: Number.MAX_SAFE_INTEGER + 1 })]) {
    const updates = [];
    requestFileInfo(document(), { getFileInfo: async () => result }, (value) => updates.push(value));
    await settle();
    assert.equal(updates.at(-1).status, 'failed');
    assert.equal(updates.at(-1).md5, null);
  }
});

test('file information accepts files grown beyond the document opening limit', async () => {
  const updates = [];
  requestFileInfo(document(), { getFileInfo: async () => diskInfo({ fileSizeBytes: 64 * 1024 * 1024 + 1 }) }, (value) => updates.push(value));
  await settle();
  assert.equal(updates.at(-1).status, 'ready');
  assert.equal(fileSizeDisplay(updates.at(-1).fileSizeBytes), '64.00 MB');
});
