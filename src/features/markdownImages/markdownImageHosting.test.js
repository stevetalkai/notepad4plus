import test from 'node:test';
import assert from 'node:assert/strict';
import { extractHostedImageURL, insertableMarkdownImage, replacingFirstImageURL } from './markdownImageHosting.js';

test('hosted links accept a remote Markdown image or one image URL, like the original', () => {
  assert.equal(extractHostedImageURL(' https://img.test/a.webp '), 'https://img.test/a.webp');
  assert.equal(extractHostedImageURL('https://img.test/page'), null);
  assert.equal(extractHostedImageURL('look https://img.test/a.png'), null);
  assert.equal(extractHostedImageURL('![x](https://img.test/page)'), 'https://img.test/page');
  assert.equal(extractHostedImageURL('![x](local.png)'), null);
  assert.equal(insertableMarkdownImage('![a]b](<https://img.test/a b.png>)'), null);
  assert.equal(insertableMarkdownImage('![logo](<https://img.test/a.png>)'), '![logo](https://img.test/a.png)');
  assert.equal(insertableMarkdownImage('https://img.test/a.png'), '![image](https://img.test/a.png)');
});

test('only the first matching inline image destination is replaced', () => {
  const text = '![a](img/a.png "t") ![b](<img/a.png>) `x`';
  assert.equal(replacingFirstImageURL(text, 'img/a.png', 'https://h.test/a.png'),
    '![a](https://h.test/a.png "t") ![b](<img/a.png>) `x`');
  assert.equal(replacingFirstImageURL('![b](<a b.png>)', 'a b.png', 'https://h.test/x (1).png'), '![b](<https://h.test/x (1).png>)');
  assert.equal(replacingFirstImageURL(text, 'other.png', 'https://h.test/a.png'), null);
});
