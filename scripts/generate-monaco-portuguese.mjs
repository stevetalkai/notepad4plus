import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const project = new URL('../', import.meta.url);
const output = new URL('src/i18n/monaco/', project);
const esm = new URL('node_modules/monaco-editor/esm/', project);
const hash = value => createHash('sha256').update(value).digest('hex');
const readJson = async url => JSON.parse(await readFile(url, 'utf8'));
const expected = {
  version: '0.54.0', slots: 2033,
  keysHash: '62c60e49fd1c000402eba046296308a31095d175ccd95deca4a854f39f7ac0ff',
  englishHash: '34ad485d1f31320f19f0f341d55d7ee293f42bd2089c49578ce6983c31bd8052',
  contentHash: '6a16b2f12fd97f2ba67c3e7b68d8e9c544967fdbf4f5da9de622fe6c7e81ea99',
};
const sources = [
  { id: 'baseline', commit: 'bcbd7ad81b5d125fd8c429629763255ad4653c50' },
  { id: 'two_verified_additions', commit: '0f157dee0cdcbf58cdf51a221ee94751c7f35e75' },
].map(source => ({ ...source,
  url: `https://raw.githubusercontent.com/microsoft/vscode-loc/${source.commit}/i18n/vscode-language-pack-pt-BR/translations/main.i18n.json`,
}));
const additions = {
  'inlineSuggest.suppressInSnippetMode': 'Controls whether inline suggestions are suppressed when in snippet mode.',
  'inlineSuggest.emptyResponseInformation': 'Controls whether to send request information from the inline suggestion provider.',
};
const additionModule = 'vs/editor/common/config/editorOptions';
const parameters = text => [...text.matchAll(/\{(\d+)\}/g)].map(match => match[1]).sort();

async function generate() {
  const pkg = await readJson(new URL('node_modules/monaco-editor/package.json', project));
  assert.equal(pkg.version, expected.version, 'Monaco version changed; review translation mapping before regenerating');
  const [keysText, englishText, metadata] = await Promise.all([
    readFile(new URL('nls.keys.json', esm), 'utf8'),
    readFile(new URL('nls.messages.json', esm), 'utf8'),
    readJson(new URL('nls.metadata.json', esm)),
  ]);
  assert.equal(hash(keysText), expected.keysHash, 'Monaco module/key order changed');
  assert.equal(hash(englishText), expected.englishHash, 'Monaco English messages changed');
  const keys = JSON.parse(keysText), english = JSON.parse(englishText);
  const downloaded = await Promise.all(sources.map(async source => {
    const response = await fetch(source.url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`${response.status}: ${source.url}`);
    const text = await response.text();
    return { source: { ...source, sha256: hash(text) }, pack: JSON.parse(text) };
  }));
  const [baseline, additionsPack] = downloaded.map(({ pack }) => pack);
  const messages = [];
  let baselineCount = 0, additionCount = 0;
  for (const [module, moduleKeys] of keys) {
    assert.deepEqual(moduleKeys, metadata.keys[module].map(key => typeof key === 'string' ? key : key.key));
    assert.deepEqual(metadata.messages[module], english.slice(messages.length, messages.length + moduleKeys.length));
    for (const key of moduleKeys) {
      const original = english[messages.length];
      const isAddition = module === additionModule && Object.hasOwn(additions, key);
      let translation;
      if (isAddition) {
        assert.equal(original, additions[key], `Unreviewed English meaning at ${module}/${key}`);
        assert.equal(baseline.contents[module]?.[key], undefined, 'Baseline changed unexpectedly');
        translation = additionsPack.contents[module]?.[key];
        additionCount++;
      } else {
        translation = baseline.contents[module]?.[key];
        baselineCount++;
      }
      assert.equal(typeof translation, 'string', `Missing translation at ${module}/${key}`);
      assert.ok(translation.length, `Empty translation at ${module}/${key}`);
      assert.deepEqual(parameters(translation), parameters(original), `Numeric parameters changed at ${module}/${key}`);
      // Repeated module/key pairs occupy repeated positions in this installed Monaco version.
      messages.push(translation);
    }
  }
  assert.equal(messages.length, expected.slots);
  assert.equal(baselineCount, 2031);
  assert.equal(additionCount, 2);
  assert.equal(hash(JSON.stringify(messages)), expected.contentHash, 'Reviewed translated content changed');
  const rows = [];
  for (let index = 0; index < messages.length; index += 3) {
    rows.push(`  ${messages.slice(index, index + 3).map(value => JSON.stringify(value)).join(', ')}`);
  }
  const resource = `[\n${rows.join(',\n')}\n]\n`;
  assert.ok(resource.split('\n').length < 800);
  const provenance = {
    locale: 'pt-BR', monacoVersion: expected.version, modules: keys.length,
    positions: messages.length, uniqueModuleKeys: new Set(keys.flatMap(([module, ids]) => ids.map(key => `${module}/${key}`))).size,
    baselinePositions: baselineCount, additionPositions: additionCount, missingPositions: 0, numericParameterErrors: 0,
    keysSha256: expected.keysHash, englishMessagesSha256: expected.englishHash,
    translatedContentSha256: expected.contentHash, resourceSha256: hash(resource), resourceBytes: Buffer.byteLength(resource),
    sources: downloaded.map(({ source }) => source),
    additions: { module: additionModule, englishMessages: additions },
    license: { name: 'MIT', url: `https://raw.githubusercontent.com/microsoft/vscode-loc/${sources[1].commit}/LICENSE.md`,
      notice: 'LICENSE.vscode-loc.txt' },
  };
  const manifest = `${JSON.stringify(provenance, null, 2)}\n`;
  if (process.argv.includes('--write')) {
    await mkdir(output, { recursive: true });
    await writeFile(new URL('pt-BR.json', output), resource);
    await writeFile(new URL('pt-BR.sources.json', output), manifest);
  } else {
    assert.equal(await readFile(new URL('pt-BR.json', output), 'utf8'), resource, 'Generated resource differs');
    assert.equal(await readFile(new URL('pt-BR.sources.json', output), 'utf8'), manifest, 'Source manifest differs');
  }
  console.log(JSON.stringify(provenance, null, 2));
}

await generate();
