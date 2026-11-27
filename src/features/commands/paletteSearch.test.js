import test from 'node:test';
import assert from 'node:assert/strict';
import { filterPaletteCommands, paletteSelection, selectedPaletteCommand } from './paletteSearch.js';

const commands = [
  { id: 'save', label: '保存文件', subtitle: '写入当前正文', keywords: ['save', 'write', 'disk'] },
  { id: 'next', label: '下一个书签', subtitle: '跳转到后续标记', keywords: ['bookmark', 'next'] },
  { id: 'locked', label: '保存副本', available: false, unavailableReason: '没有文档' },
];
test('command search follows main title, subtitle and keyword matching without trimming the query', () => {
  assert.deepEqual(filterPaletteCommands(commands, 'DISK').map(x => x.id), ['save']);
  assert.deepEqual(filterPaletteCommands(commands, '后续').map(x => x.id), ['next']);
  assert.deepEqual(filterPaletteCommands(commands, '保存').map(x => x.id), ['save', 'locked']);
  assert.equal(filterPaletteCommands(commands, ' disk ').length, 0);
  assert.deepEqual(filterPaletteCommands(commands, ''), commands);
});
test('keyboard navigation clamps both boundaries and keeps zero for an empty search', () => {
  assert.equal(paletteSelection(0, 3, -1), 0);
  assert.equal(paletteSelection(2, 3, 1), 2);
  assert.equal(paletteSelection(2, 0, 1), 0);
  assert.equal(paletteSelection(2, 1, 0), 0);
});
test('unavailable rows and empty results never run a command', () => {
  assert.equal(selectedPaletteCommand(commands, 2), null);
  assert.equal(selectedPaletteCommand([], 0), null);
  assert.equal(selectedPaletteCommand(commands, 0), commands[0]);
});
