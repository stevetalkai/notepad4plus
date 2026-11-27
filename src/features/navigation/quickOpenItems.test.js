import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQuickOpenItems } from './quickOpenItems.js';

const documents = [
  { id: 'second', name: 'Report.TXT', path: '/selected/Report.TXT', text: 'hidden body match' },
  { id: 'draft', name: 'Untitled-2', path: null },
  { id: 'first', name: 'Notes.txt', path: '/elsewhere/Notes.txt', dirty: true },
];
const recent = [
  { id: 'seen', name: 'different recent title', path: '/elsewhere/Notes.txt' },
  { id: 'newer', name: 'z-new.txt', path: '/recent/z-new.txt' },
  { id: 'older', name: 'a-old.txt', path: '/recent/a-old.txt' },
];

test('empty query keeps current tab order, drafts, then existing recent order without sorting', () => {
  const items = buildQuickOpenItems({ documents, recent });
  assert.deepEqual(items.map(({ id }) => id), ['second', 'draft', 'first', 'newer', 'older']);
  assert.deepEqual(items.map(({ type, group }) => [type, group]), [['open', 'tabs'], ['open', 'tabs'], ['open', 'tabs'], ['recent', 'recent'], ['recent', 'recent']]);
  assert.equal(items[1].path, null);
  assert.equal('dirty' in items[2], false);
  assert.equal('text' in items[0], false);
});

test('recent duplicates are excluded by all open paths before filtering the query', () => {
  assert.deepEqual(buildQuickOpenItems({ documents, recent, query: 'different recent title' }), []);
});

test('query is a literal substring of title or complete path and is not trimmed or tokenized', () => {
  assert.deepEqual(buildQuickOpenItems({ documents, recent, query: 'REPORT' }).map(({ id }) => id), ['second']);
  assert.deepEqual(buildQuickOpenItems({ documents, recent, query: '/SELECTED/' }).map(({ id }) => id), ['second']);
  assert.deepEqual(buildQuickOpenItems({ documents, recent, query: ' Report' }), []);
  assert.deepEqual(buildQuickOpenItems({ documents, recent, query: 'Report ' }), []);
  assert.deepEqual(buildQuickOpenItems({ documents, recent, query: 'Report Notes' }), []);
  assert.deepEqual(buildQuickOpenItems({ documents, recent, query: 'Rport' }), []);
  assert.deepEqual(buildQuickOpenItems({ documents, recent, query: '*.TXT' }), []);
});

test('candidate creation never reads document body and never truncates or pages the supplied list', () => {
  const unreadable = { id: 'body', name: 'name.txt', path: '/name.txt', get text() { assert.fail('Body must not be read'); } };
  assert.deepEqual(buildQuickOpenItems({ documents: [unreadable], query: 'body only' }), []);
  const many = Array.from({ length: 320 }, (_, i) => ({ id: `r${i}`, name: `${i}.txt`, path: `/${i}.txt` }));
  assert.equal(buildQuickOpenItems({ recent: many }).length, 320);
});

test('search folding is not used to merge case-distinct native display paths', () => {
  const items = buildQuickOpenItems({ documents: [{ id: 'upper', name: 'A.txt', path: '/A.txt' }],
    recent: [{ id: 'lower', name: 'a.txt', path: '/a.txt' }], query: 'a.txt' });
  assert.deepEqual(items.map(({ id }) => id), ['upper', 'lower']);
});

test('caller data is unchanged and result metadata is a separate snapshot', () => {
  const before = JSON.stringify({ documents, recent });
  const items = buildQuickOpenItems({ documents, recent });
  items[0].name = 'changed';
  assert.equal(JSON.stringify({ documents, recent }), before);
  assert.throws(() => buildQuickOpenItems({ query: null }), TypeError);
});
