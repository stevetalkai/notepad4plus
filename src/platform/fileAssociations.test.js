import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

test('Windows offers the 100 text extensions as Open-with candidates only', () => {
  const hook = read('../../src-tauri/bundle/windows/hooks.nsh');
  const extensions = [...hook.matchAll(/WriteRegStr SHCTX "Software\\Classes\\\.([^\\"]+)\\OpenWithProgids"/g)].map(match => match[1]);
  assert.equal(new Set(extensions).size, 100);
  for (const ext of extensions) {
    assert.ok(hook.includes(`"Software\\Classes\\.${ext}\\OpenWithProgids" "notePadPlusPlusPlus.TextFile" ""`), ext);
    assert.ok(hook.includes(`DeleteRegValue SHCTX "Software\\Classes\\.${ext}\\OpenWithProgids" "notePadPlusPlusPlus.TextFile"`), ext);
  }
  // Never the extension's default value (its default ProgID) nor UserChoice.
  assert.doesNotMatch(hook, /Software\\Classes\\\.[a-z0-9]+" ""/);
  assert.doesNotMatch(hook, /UserChoice/);
  const config = JSON.parse(read('../../src-tauri/tauri.conf.json'));
  assert.deepEqual(config.bundle.fileAssociations.map(item => item.ext), [['nppscript']], 'Tauri associations stay app-owned');
  assert.equal(config.bundle.windows.nsis.installerHooks, 'bundle/windows/hooks.nsh');
});

test('Linux lists text types without claiming defaults and defines the three custom types', () => {
  const desktop = read('../../src-tauri/bundle/linux/main.desktop');
  const types = desktop.match(/^MimeType=(.*);$/m)[1].split(';');
  for (const type of ['application/vnd.notepadpppp.script+json', 'text/plain', 'text/markdown', 'application/json',
    'text/x-jsonc', 'text/x-json5', 'text/x-mdx', 'inode/directory']) assert.ok(types.includes(type), type);
  assert.equal(new Set(types).size, types.length);
  assert.match(desktop, /^Exec=\{\{exec\}\} %U$/m);
  const mime = read('../../src-tauri/bundle/linux/notepad-script.xml');
  for (const glob of ['*.nppscript', '*.jsonc', '*.json5', '*.mdx']) assert.ok(mime.includes(`<glob pattern="${glob}"/>`), glob);
});

test('Windows installs a separate folder action that passes the selected path and removes only its own menu', () => {
  const hook = read('../../src-tauri/bundle/windows/hooks.nsh');
  const verb = 'Software\\Classes\\Directory\\shell\\${MAINBINARYNAME}.OpenFolder';
  assert.ok(hook.includes('"' + verb + '" "MUIVerb" "${PRODUCTNAME} – $(NotepadOpenFolder)"'));
  assert.ok(hook.includes('"' + verb + '\\command" "" \'"$INSTDIR\\${MAINBINARYNAME}.exe" "%1"\''));
  assert.ok(hook.includes('DeleteRegKey SHCTX "' + verb + '"'));
  assert.doesNotMatch(hook, /DeleteRegKey SHCTX "Software\\Classes\\Directory(?:\\shell)?"/);
});
