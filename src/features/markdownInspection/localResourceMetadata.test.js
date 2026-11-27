import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalResourceMetadataProbe } from './localResourceMetadata.js';

const resources = urls => urls.map((url, index) => ({ url, kind: 'image', line: index + 1 }));

test('drafts and browser mode skip local resources without a native request', async () => {
  let calls = 0;
  const platform = { checkMarkdownLocalResources: async () => { calls++; } };
  const draft = await createLocalResourceMetadataProbe({ platform, documentId: 'doc', path: null })(resources(['a.png']));
  assert.equal(draft.available, false); assert.equal(calls, 0);
  const browser = await createLocalResourceMetadataProbe({ platform: { checkMarkdownLocalResources: () => Promise.reject({ code: 'desktopRequired' }) },
    documentId: 'doc', path: '/notes.md' })(resources(['a.png']));
  assert.equal(browser.available, false);
});

test('unique references are checked in batches of 256 and invalid replies become partial failures', async () => {
  const requests = [];
  let sequence = 0;
  const platform = { checkMarkdownLocalResources: async request => {
    requests.push(request);
    if (requests.length === 2) return { requestId: 'stale', available: true, results: [] };
    return { requestId: request.requestId, available: true,
      results: request.references.map(reference => ({ reference, status: reference === 'missing.png' ? 404 : 200, code: null })) };
  } };
  const urls = ['missing.png', 'missing.png', ...Array.from({ length: 299 }, (_, index) => `image-${index}.png`)];
  const probe = createLocalResourceMetadataProbe({ platform, documentId: 'doc', path: '/notes.md', makeRequestId: () => `r${++sequence}` });
  const result = await probe(resources(urls));
  assert.deepEqual(requests.map(request => request.references.length), [256, 44]);
  assert.deepEqual(requests.map(request => [request.documentId, request.requestId]), [['doc', 'r1'], ['doc', 'r2']]);
  assert.equal(result.available, true); assert.equal(result.results.size, 300);
  assert.equal(result.results.get('missing.png').status, 404);
  assert.deepEqual(result.results.get('image-298.png'), { reference: 'image-298.png', status: null, code: 'metadata_failed' });
});

test('cancellation stops further batches', async () => {
  const controller = new AbortController();
  let calls = 0;
  const platform = { checkMarkdownLocalResources: async request => {
    calls++; controller.abort();
    return { requestId: request.requestId, available: true, results: request.references.map(reference => ({ reference, status: 200, code: null })) };
  } };
  const probe = createLocalResourceMetadataProbe({ platform, documentId: 'doc', path: '/notes.md' });
  await assert.rejects(probe(resources(Array.from({ length: 300 }, (_, index) => `${index}.png`)), controller.signal), { name: 'AbortError' });
  assert.equal(calls, 1);
});
