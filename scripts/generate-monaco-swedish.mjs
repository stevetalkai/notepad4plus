import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

// Swedish is a project translation, not a Microsoft language pack. The source
// records use module/key identities; the installed Monaco order is only applied
// after every record and its protected syntax have been checked.
const project = new URL('../', import.meta.url);
const directory = new URL('src/i18n/monaco/', project);
const esm = new URL('node_modules/monaco-editor/esm/', project);
const hash = value => createHash('sha256').update(value).digest('hex');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const expected = {
  version: '0.54.0', slots: 2033, uniqueKeys: 1986,
  keysSha256: '62c60e49fd1c000402eba046296308a31095d175ccd95deca4a854f39f7ac0ff',
  englishSha256: '34ad485d1f31320f19f0f341d55d7ee293f42bd2089c49578ce6983c31bd8052',
};
const identity = (module, key) => JSON.stringify([module, key]);
const sortedMatches = (text, pattern) => [...text.matchAll(pattern)].map(match => match[0]).sort();
const quotedLiterals = text => [...text.matchAll(/['"]([a-z][A-Za-z0-9_.#/-]*)['"]/g)].map(match => match[1]).sort();

export function protectedSyntax(text) {
  return {
    parameters: sortedMatches(text, /\{\d+\}/g),
    numbers: sortedMatches(text, /\d+(?:\.\d+)*/g),
    urls: sortedMatches(text, /https?:\/\/[^\s<>"'\])]+(?:\([^\s<>]*\))?/g),
    code: sortedMatches(text, /`+[^`]*`+/g),
    quotedLiterals: quotedLiterals(text),
    identifiers: sortedMatches(text, /\b[a-z]+(?:[A-Z][A-Za-z0-9]*)+\b/g),
    html: sortedMatches(text, /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?>/g),
    variables: sortedMatches(text, /\$\([^)]+\)|\$\{[^}]+\}|\$[A-Za-z0-9_]+/g),
    commands: sortedMatches(text, /\]\([^)]*\)/g),
    escapes: sortedMatches(text, /\\(?:[nrt\\]|u[0-9a-fA-F]{4})/g),
    newlines: sortedMatches(text, /\r\n|\r|\n/g),
    mnemonics: sortedMatches(text, /&&/g),
    formatting: sortedMatches(text, /\*\*|__|(?<!\w)_(?=\w)|(?<=\w)_(?!\w)/g),
  };
}

function formatArray(values) {
  const lines = [];
  for (let index = 0; index < values.length; index += 3) {
    lines.push(`  ${values.slice(index, index + 3).map(value => JSON.stringify(value)).join(', ')}`);
  }
  return `[\n${lines.join(',\n')}\n]\n`;
}

async function generate() {
  assert.equal((await json(new URL('node_modules/monaco-editor/package.json', project))).version, expected.version);
  const [keyText, englishText, metadata, source] = await Promise.all([
    readFile(new URL('nls.keys.json', esm), 'utf8'),
    readFile(new URL('nls.messages.json', esm), 'utf8'),
    json(new URL('nls.metadata.json', esm)),
    json(new URL('sv.translations.json', directory)),
  ]);
  assert.equal(hash(keyText), expected.keysSha256, 'Monaco module/key order changed; review before generating');
  assert.equal(hash(englishText), expected.englishSha256, 'Monaco English changed; review before generating');
  assert.equal(source.monacoVersion, expected.version);
  assert.equal(source.keysSha256, expected.keysSha256);
  assert.equal(source.englishSha256, expected.englishSha256);
  assert.equal(source.entries.length, expected.uniqueKeys);
  const translations = new Map();
  for (const entry of source.entries) {
    assert.equal(typeof entry.module, 'string');
    assert.equal(typeof entry.key, 'string');
    assert.equal(typeof entry.english, 'string');
    assert.equal(typeof entry.translation, 'string');
    assert.ok(entry.translation.length, `Empty translation at ${entry.module}/${entry.key}`);
    const id = identity(entry.module, entry.key);
    assert.ok(!translations.has(id), `Repeated translation identity ${id}`);
    assert.deepEqual(protectedSyntax(entry.translation), protectedSyntax(entry.english), `Protected syntax changed at ${id}`);
    translations.set(id, entry);
  }
  const messages = [], used = new Set();
  const keys = JSON.parse(keyText), english = JSON.parse(englishText);
  for (const [module, moduleKeys] of keys) {
    assert.deepEqual(moduleKeys, metadata.keys[module].map(key => typeof key === 'string' ? key : key.key));
    assert.deepEqual(metadata.messages[module], english.slice(messages.length, messages.length + moduleKeys.length));
    for (const key of moduleKeys) {
      const id = identity(module, key), entry = translations.get(id);
      assert.ok(entry, `Missing translation at ${id}`);
      assert.equal(entry.english, english[messages.length], `Source meaning changed at ${id}`);
      used.add(id);
      messages.push(entry.translation);
    }
  }
  assert.equal(used.size, expected.uniqueKeys, 'Unexpected extra source entries');
  assert.equal(messages.length, expected.slots);
  const resource = formatArray(messages);
  assert.ok(resource.split('\n').length < 800);
  const license = await readFile(new URL('sv.LICENSE.txt', directory));
  assert.deepEqual(license, await readFile(new URL('node_modules/monaco-editor/LICENSE', project)), 'MIT notice changed');
  const provenance = {
    locale: 'sv', monacoVersion: expected.version, origin: 'project-translation',
    modules: keys.length, positions: messages.length, uniqueModuleKeys: used.size,
    missingPositions: 0, protectedSyntaxErrors: 0,
    keysSha256: expected.keysSha256, englishMessagesSha256: expected.englishSha256,
    translationSourceSha256: hash(await readFile(new URL('sv.translations.json', directory))),
    translatedContentSha256: hash(JSON.stringify(messages)), resourceSha256: hash(resource),
    resourceBytes: Buffer.byteLength(resource), semanticReview: source.semanticReview,
    source: 'sv.translations.json', license: { name: 'MIT', notice: 'sv.LICENSE.txt',
      sha256: hash(license), documentation: 'sv.sources.md',
      url: 'https://github.com/microsoft/monaco-editor/blob/main/LICENSE.txt' },
  };
  const manifest = `${JSON.stringify(provenance, null, 2)}\n`;
  if (process.argv.includes('--write')) {
    await writeFile(new URL('sv.json', directory), resource);
    await writeFile(new URL('sv.sources.json', directory), manifest);
  } else {
    assert.equal(await readFile(new URL('sv.json', directory), 'utf8'), resource, 'Resource differs from module/key source');
    assert.equal(await readFile(new URL('sv.sources.json', directory), 'utf8'), manifest, 'Provenance differs');
  }
  console.log(JSON.stringify(provenance, null, 2));
}

if (process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url) await generate();
