import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { protectedSyntax } from '../../../scripts/generate-monaco-swedish.mjs';

const project = new URL('../../../', import.meta.url);
const esm = new URL('node_modules/monaco-editor/esm/', project);
const portuguese = new URL('src/i18n/monaco/', project);
const read = url => fs.readFileSync(url, 'utf8');
const json = url => JSON.parse(read(url));
const hash = value => createHash('sha256').update(value).digest('hex');
const keysText = read(new URL('nls.keys.json', esm));
const englishText = read(new URL('nls.messages.json', esm));
const keys = JSON.parse(keysText);
const english = JSON.parse(englishText);
const metadata = json(new URL('nls.metadata.json', esm));
const slots = keys.flatMap(([module, ids]) => ids.map(key => ({ module, key })));
const parameters = text => [...text.matchAll(/\{(\d+)\}/g)].map(match => match[1]).sort();
const provenance = json(new URL('pt-BR.sources.json', portuguese));
const translatedText = read(new URL('pt-BR.json', portuguese));
const translated = JSON.parse(translatedText);

function officialResource(locale) {
  const name = `nls.messages${locale === 'en' ? '' : `.${locale}`}.js`;
  const source = read(new URL(name, esm));
  if (locale !== 'en') assert.match(source.slice(0, 320), /Version: 0\.54\.0\(/, `${locale}: resource version`);
  const context = vm.createContext({});
  vm.runInContext(source, context, { filename: name, timeout: 1000 });
  assert.ok(Array.isArray(context._VSCODE_NLS_MESSAGES), `${locale}: message array`);
  return { messages: Array.from(context._VSCODE_NLS_MESSAGES), language: context._VSCODE_NLS_LANGUAGE };
}

function validateMessages(messages, locale, nullable = new Set()) {
  assert.equal(messages.length, slots.length, `${locale}: positional coverage`);
  for (let index = 0; index < slots.length; index++) {
    const { module, key } = slots[index];
    const label = `${locale}: ${index} ${module}/${key}`;
    const value = messages[index];
    if (value === null && nullable.has(index)) continue;
    assert.equal(typeof value, 'string', `${label}: missing text`);
    assert.ok(value.length > 0, `${label}: empty text`);
    assert.deepEqual(parameters(value), parameters(english[index]), `${label}: numeric parameters`);
  }
}

test('locked Monaco metadata, module keys and English positions describe the same 2033 messages', () => {
  assert.equal(json(new URL('package.json', project)).dependencies['monaco-editor'], '0.54.0');
  assert.equal(json(new URL('node_modules/monaco-editor/package.json', project)).version, '0.54.0');
  assert.equal(keys.length, 172);
  assert.equal(slots.length, 2033);
  assert.equal(english.length, 2033);
  assert.equal(new Set(keys.map(([module]) => module)).size, 172);
  assert.deepEqual(Object.keys(metadata.keys), keys.map(([module]) => module));
  assert.deepEqual(Object.keys(metadata.messages), keys.map(([module]) => module));
  let offset = 0;
  for (const [module, ids] of keys) {
    assert.deepEqual(ids, metadata.keys[module].map(value => typeof value === 'string' ? value : value.key), module);
    assert.deepEqual(metadata.messages[module], english.slice(offset, offset + ids.length), module);
    offset += ids.length;
  }
  assert.equal(hash(keysText), '62c60e49fd1c000402eba046296308a31095d175ccd95deca4a854f39f7ac0ff');
  assert.equal(hash(englishText), '34ad485d1f31320f19f0f341d55d7ee293f42bd2089c49578ce6983c31bd8052');
});

for (const locale of ['de', 'es', 'fr', 'it', 'ja', 'ko', 'ru', 'zh-cn']) {
  test(`official ${locale} messages cover the locked positions and preserve every numeric parameter`, () => {
    const resource = officialResource(locale);
    assert.equal(resource.language, locale);
    validateMessages(resource.messages, locale, new Set([337, 340]));
  });
}

test('official English side-effect resource exactly matches the indexed English metadata', () => {
  const resource = officialResource('en');
  assert.deepEqual(resource.messages, english);
  validateMessages(resource.messages, 'en');
});

test('Portuguese has complete module coverage, including repeated keys and the two reviewed additions', () => {
  validateMessages(translated, 'pt-BR');
  const unique = new Map();
  for (let index = 0; index < slots.length; index++) {
    const { module, key } = slots[index];
    const name = `${module}/${key}`;
    if (unique.has(name)) assert.equal(translated[index], unique.get(name), `${name}: repeated position`);
    else unique.set(name, translated[index]);
  }
  assert.equal(unique.size, 1986);
  assert.equal(provenance.uniqueModuleKeys, unique.size);
  const additions = slots.flatMap(({ module, key }, index) =>
    module === provenance.additions.module && Object.hasOwn(provenance.additions.englishMessages, key)
      ? [{ key, original: english[index] }] : []);
  assert.equal(additions.length, 2);
  assert.deepEqual(Object.fromEntries(additions.map(({ key, original }) => [key, original])), {
    'inlineSuggest.suppressInSnippetMode': 'Controls whether inline suggestions are suppressed when in snippet mode.',
    'inlineSuggest.emptyResponseInformation': 'Controls whether to send request information from the inline suggestion provider.',
  });
  assert.deepEqual(provenance.additions.englishMessages, Object.fromEntries(additions.map(({ key, original }) => [key, original])));
});

test('Portuguese provenance fingerprints bind the reviewed sources to this Monaco version and resource', () => {
  assert.equal(provenance.locale, 'pt-BR');
  assert.equal(provenance.monacoVersion, '0.54.0');
  assert.equal(provenance.modules, 172);
  assert.equal(provenance.positions, 2033);
  assert.equal(provenance.baselinePositions, 2031);
  assert.equal(provenance.additionPositions, 2);
  assert.equal(provenance.missingPositions, 0);
  assert.equal(provenance.numericParameterErrors, 0);
  assert.equal(provenance.keysSha256, hash(keysText));
  assert.equal(provenance.englishMessagesSha256, hash(englishText));
  assert.equal(provenance.translatedContentSha256, hash(JSON.stringify(translated)));
  assert.equal(provenance.translatedContentSha256, '6a16b2f12fd97f2ba67c3e7b68d8e9c544967fdbf4f5da9de622fe6c7e81ea99');
  assert.equal(provenance.resourceSha256, hash(translatedText));
  assert.equal(provenance.resourceBytes, Buffer.byteLength(translatedText));
  // These fingerprints were reviewed during generation. This offline check does
  // not fetch the upstream source packs or execute the networked generator.
  assert.deepEqual(provenance.sources, [
    {
      id: 'baseline', commit: 'bcbd7ad81b5d125fd8c429629763255ad4653c50',
      url: 'https://raw.githubusercontent.com/microsoft/vscode-loc/bcbd7ad81b5d125fd8c429629763255ad4653c50/i18n/vscode-language-pack-pt-BR/translations/main.i18n.json',
      sha256: 'b8ee53ad9e8a955e1906468542ec5d2e0de31d0d34db64c08e3b6147e1dee112',
    },
    {
      id: 'two_verified_additions', commit: '0f157dee0cdcbf58cdf51a221ee94751c7f35e75',
      url: 'https://raw.githubusercontent.com/microsoft/vscode-loc/0f157dee0cdcbf58cdf51a221ee94751c7f35e75/i18n/vscode-language-pack-pt-BR/translations/main.i18n.json',
      sha256: 'a43cf042bebd267fe7c9dce3723b13682e1fb745ef1b5632cfadeda57df83869',
    },
  ]);
});

test('Portuguese Microsoft MIT license is preserved verbatim in the public distribution', () => {
  assert.equal(provenance.license.name, 'MIT');
  assert.equal(provenance.license.url,
    'https://raw.githubusercontent.com/microsoft/vscode-loc/0f157dee0cdcbf58cdf51a221ee94751c7f35e75/LICENSE.md');
  const license = read(new URL(provenance.license.notice, portuguese));
  assert.match(license, /Copyright \(c\) Microsoft Corporation/);
  assert.match(license, /MIT License/);
  assert.match(license, /permission notice shall be included in all\s+copies/);
  assert.equal(hash(license), 'f0af48e237b08e5e37b88d41a27ff37c2c3eff87675d11052bd730e680202888');
  assert.equal(read(new URL('public/licenses/vscode-loc.txt', project)), license);
});

test('project Swedish covers every indexed position with preserved syntax and repeated module keys', () => {
  assert.ok(!fs.existsSync(new URL('nls.messages.sv.js', esm)));
  const swedish = json(new URL('sv.json', portuguese));
  validateMessages(swedish, 'sv');
  const unique = new Map();
  for (let index = 0; index < slots.length; index++) {
    const name = `${slots[index].module}/${slots[index].key}`;
    assert.deepEqual(protectedSyntax(swedish[index]), protectedSyntax(english[index]), name);
    if (unique.has(name)) assert.equal(swedish[index], unique.get(name));
    else unique.set(name, swedish[index]);
  }
  assert.equal(unique.size, 1986);
});

test('Swedish source fingerprints and distribution license identify a project translation without claiming native review', () => {
  const notes = read(new URL('sv.sources.md', portuguese));
  const sourceText = read(new URL('sv.translations.json', portuguese));
  const resource = read(new URL('sv.json', portuguese));
  const source = json(new URL('sv.sources.json', portuguese));
  assert.equal(source.origin, 'project-translation');
  assert.equal(source.monacoVersion, '0.54.0');
  assert.equal(source.modules, 172);
  assert.equal(source.positions, 2033);
  assert.equal(source.uniqueModuleKeys, 1986);
  assert.equal(source.missingPositions, 0);
  assert.equal(source.protectedSyntaxErrors, 0);
  assert.equal(source.keysSha256, hash(keysText));
  assert.equal(source.englishMessagesSha256, hash(englishText));
  assert.equal(source.translationSourceSha256, hash(sourceText));
  assert.equal(source.translatedContentSha256, hash(JSON.stringify(JSON.parse(resource))));
  assert.equal(source.resourceSha256, hash(resource));
  assert.equal(source.resourceBytes, Buffer.byteLength(resource));
  assert.match(notes, /不是 Microsoft 官方瑞典语翻译/);
  assert.match(notes, /尚未经过瑞典语母语人员/);
  const license = read(new URL('sv.LICENSE.txt', portuguese));
  assert.equal(license, read(new URL('node_modules/monaco-editor/LICENSE', project)));
  assert.equal(license, read(new URL('public/licenses/monaco-editor-swedish.txt', project)));
  const loaders = read(new URL('src/features/editor/editorLocaleResources.js', project));
  assert.match(loaders, /sv: \(\) => import\('\.\.\/\.\.\/i18n\/monaco\/sv\.json'\)/);
});
