import test from 'node:test';
import assert from 'node:assert/strict';
import { processMarkdownPreview } from './renderer.js';

test('the pinned renderer keeps formulas, highlighted code and diagrams while removing executable document markup', async () => {
  const result = await processMarkdownPreview([
    '# Formula', '', '$x^2 + y^2$', '', '$$', '\\frac{1}{2}', '$$', '',
    '```javascript', 'const answer = 42;', '```', '',
    '```mermaid', 'graph TD; A-->B;', '```', '',
    '<script>window.bad = true</script>', '',
    '<img src="./image.png" onerror="window.bad = true">', '',
    '<a href="javascript:alert(1)">unsafe link</a>',
  ].join('\n'));
  assert.equal(result.error, null);
  assert.match(result.html, /class="katex"/u);
  assert.match(result.html, /katex-display/u);
  assert.match(result.html, /hljs-keyword/u);
  assert.match(result.html, /language-mermaid/u);
  assert.ok(result.blocks.some(block => block.type === 'math'));
  assert.ok(result.blocks.some(block => block.type === 'mermaid'));
  assert.doesNotMatch(result.html, /<script|onerror=|href="javascript:/iu);
});
