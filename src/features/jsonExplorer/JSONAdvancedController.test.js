import test from 'node:test';
import assert from 'node:assert/strict';
import { advancedExplorer, settleJSONRequests } from './jsonAdvancedTestSupport.js';

test('search, related inspection and related copy work without any permission request', async () => {
  const f = await advancedExplorer();
  assert.equal(await f.controller.beginSearch(), true); assert.equal(f.counters.searches, 1);
  f.controller.closeSearch();
  f.controller.selectNode(f.node(['items', 0, 'value']), { reveal: false });
  const related = f.controller.snapshot.relatedValues;
  assert.equal(related.pattern, '$.items[*].value');
  assert.equal(related.presentCount, 3); assert.equal(related.missingCount, 1); assert.equal(related.nullCount, 1);
  assert.equal(await f.controller.copyRelatedValues(), true); assert.equal(f.writes.at(-1).text, '1\nnull\nmissing');
  assert.equal(await f.controller.copy('copyValue'), true); assert.equal(f.writes.at(-1).text, '1');
  f.controller.dispose();
});

test('search keeps source ranking and 200-result limit, scopes a selected result to its parent and preserves the query across edits', async () => {
  const f = await advancedExplorer({ text: JSON.stringify({ items: Array.from({ length: 240 }, (_, value) => ({ value })) }) });
  await f.controller.beginSearch(); await f.controller.setSearchQuery('value'); await f.controller.setSearchScope('key');
  const state = f.controller.snapshot.search;
  assert.equal(state.results.length, 200); assert.ok(state.results.every(result => result.field === 'key'));
  assert.equal(state.results[0].node.value, 0);
  const result = state.results[3], selectedPath = result.node.path;
  assert.equal(f.controller.selectSearchResult(result), true);
  assert.equal(f.controller.snapshot.search.open, false);
  assert.equal(f.controller.search.viewRoot().pathKey, JSON.stringify(['items', 3]));
  assert.equal(f.controller.snapshot.selectedId, result.node.id);
  await f.controller.beginSearch(); await f.controller.setSearchQuery('value');
  f.buffer.text = JSON.stringify({ inserted: 1, items: Array.from({ length: 240 }, (_, value) => ({ value: value + 1 })) });
  f.buffer.revision++; f.emit(); await f.controller.refresh(); await settleJSONRequests();
  assert.equal(f.controller.snapshot.search.query, 'value'); assert.equal(f.controller.snapshot.search.scope, 'key');
  assert.equal(f.controller.snapshot.selectedId, f.node(selectedPath).id);
  assert.equal(f.controller.search.viewRoot().pathKey, JSON.stringify(['items', 3]));
  assert.equal(f.controller.selectSearchResult(result), false);
  f.controller.closeSearch(); assert.equal(f.controller.navigateToPathSegment(f.controller.snapshot.document.root), true);
  assert.equal(f.controller.search.viewRoot(), f.controller.snapshot.document.root); f.controller.dispose();
});

test('a closed search stops updating and related values follow the selected node', async () => {
  const f = await advancedExplorer();
  await f.controller.beginSearch(); await f.controller.setSearchQuery('value');
  assert.ok(f.controller.snapshot.search.results.length > 0);
  const before = f.counters.searches;
  f.controller.closeSearch(); assert.equal(await f.controller.setSearchQuery('other'), false);
  assert.equal(f.counters.searches, before); assert.equal(f.controller.snapshot.search.open, false);
  f.controller.selectNode(f.node(['items', 0, 'value']), { reveal: false });
  assert.equal(f.controller.snapshot.relatedValues.pattern, '$.items[*].value');
  f.controller.selectNode(f.node(['items']), { reveal: false });
  assert.notEqual(f.controller.snapshot.relatedValues?.pattern, '$.items[*].value');
  f.controller.dispose();
});
