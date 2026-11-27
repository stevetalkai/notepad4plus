import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The product is notePad++++ (four pluses), like the macOS edition. Three pluses
// remain only in real macOS data paths and the original script demo samples.
const threePlus = /notePad\+\+\+(?!\+)/;
const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

test('every interface language and visible product label uses notePad++++', () => {
  for (const locale of ['zh-Hans', 'en', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'pt-BR', 'ru', 'sv']) {
    const strings = JSON.parse(read(`../i18n/locales/${locale}.json`));
    for (const [key, value] of Object.entries(strings)) assert.doesNotMatch(value, threePlus, `${locale}: ${key}`);
  }
  for (const path of ['../components/Welcome.jsx', '../components/Dialog.jsx', '../features/layout/DocumentWorkspace.jsx',
    '../../index.html', '../../src-tauri/tauri.conf.json', '../../src-tauri/tauri.windows.conf.json',
    '../../src-tauri/tauri.linux.conf.json', '../../src-tauri/src/menu.rs', '../../src-tauri/bundle/linux/notepad-script.xml']) {
    assert.doesNotMatch(read(path), threePlus, path);
  }
  assert.match(read('../components/Welcome.jsx'), /notePad<span>\+\+\+\+<\/span>/);
  for (const platform of ['windows', 'linux']) {
    assert.equal(JSON.parse(read(`../../src-tauri/tauri.${platform}.conf.json`)).productName, 'notePad++++');
  }
});
