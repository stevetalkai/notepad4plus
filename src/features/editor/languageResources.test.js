import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { basicLanguageDefinitions } from './basicLanguageDefinitions.js';
import { installLanguageReplay } from './languageReplay.js';
import { registerLanguageResources } from './languageResources.js';

function languageApi() {
  const basic = new Map();
  const rich = new Map();
  const encountered = new Set();
  const factories = new Map();
  const configurations = new Map();
  const registered = new Map();
  const listen = (listeners, id, callback) => {
    const set = listeners.get(id) ?? new Set();
    listeners.set(id, set);
    set.add(callback);
    return { dispose: () => set.delete(callback) };
  };
  const fire = (listeners, id) => {
    for (const callback of [...(listeners.get(id) ?? [])]) callback();
    listeners.delete(id);
  };
  const api = {
    onLanguage: (id, callback) => listen(rich, id, callback),
    onLanguageEncountered: (id, callback) => listen(basic, id, callback),
    register: (definition) => registered.set(definition.id, definition),
    registerTokensProviderFactory(id, factory) {
      factories.set(id, factory);
      return { dispose: () => factories.delete(id) };
    },
    setLanguageConfiguration(id, configuration) {
      configurations.set(id, configuration);
      return { dispose: () => configurations.delete(id) };
    },
  };
  return { api, factories, configurations, registered, request(id, richFeatures = true) {
    const key = `${richFeatures ? 'rich' : 'basic'}:${id}`;
    if (encountered.has(key)) return;
    encountered.add(key);
    fire(basic, id);
    if (richFeatures) fire(rich, id);
  } };
}

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

test('startup registers every installed Monaco language without importing a grammar', () => {
  const fake = languageApi();
  const resources = registerLanguageResources({ languages: fake.api, definitions: basicLanguageDefinitions });
  assert.equal(fake.registered.size, 91);
  const directory = new URL('../../../node_modules/monaco-editor/esm/vs/basic-languages/', import.meta.url);
  const native = [];
  for (const match of fs.readFileSync(new URL('monaco.contribution.js', directory), 'utf8').matchAll(/import "\.\/([^/]+)\//g)) {
    const source = fs.readFileSync(new URL(`${match[1]}/${match[1]}.contribution.js`, directory), 'utf8').replace(/^import .*;$/gm, '');
    vm.runInNewContext(source, { registerLanguage({ loader, ...definition }) { native.push(JSON.parse(JSON.stringify(definition))); } });
  }
  assert.deepEqual([...fake.registered.values()].filter(({ id }) => id !== 'json' && id !== 'json5'), native);
  assert.equal(fake.configurations.size, 0);
  resources.dispose();
  assert.equal(fake.factories.size, 0);
});

test('basic tokenization loads just its grammar, sharing concurrent requests and configuration', async () => {
  const fake = languageApi();
  const gate = deferred();
  let imports = 0;
  let richImports = 0;
  const resources = registerLanguageResources({ languages: fake.api,
    definitions: [{ id: 'javascript', load: () => { imports++; return gate.promise; } }],
    services: [{ ids: ['javascript'], load: async () => { richImports++; } }],
  });
  fake.request('javascript', false);
  const tokenization = fake.factories.get('javascript').create();
  await Promise.resolve();
  assert.equal(imports, 1);
  assert.equal(richImports, 0);
  const grammar = { language: { tokenizer: {} }, conf: { comments: { lineComment: '//' } } };
  gate.resolve(grammar);
  assert.equal(await tokenization, grammar.language);
  assert.equal(fake.configurations.get('javascript'), grammar.conf);
  fake.request('javascript');
  await resources.load('javascript');
  assert.equal(imports, 1);
  assert.equal(richImports, 1);
  resources.dispose();
});

test('a disposed resource manager cannot install a late grammar configuration', async () => {
  const fake = languageApi();
  const gate = deferred();
  const resources = registerLanguageResources({ languages: fake.api,
    definitions: [{ id: 'json', load: () => gate.promise }],
  });
  const loading = resources.load('json');
  await Promise.resolve();
  resources.dispose();
  gate.resolve({ language: {}, conf: { comments: {} } });
  await loading;
  assert.equal(fake.configurations.size, 0);
  assert.equal(fake.factories.size, 0);
});

test('an import failure does not poison the cache and can be retried explicitly', async () => {
  const fake = languageApi();
  let requests = 0;
  const resources = registerLanguageResources({ languages: fake.api,
    definitions: [{ id: 'typescript', load: async () => {
      if (++requests === 1) throw new Error('temporary import failure');
      return { language: {}, conf: {} };
    } }],
  });
  await assert.rejects(resources.load('typescript'), /temporary import failure/);
  await resources.load('typescript');
  assert.equal(requests, 2);
  assert.equal(fake.configurations.size, 1);
  resources.dispose();
});

function loadOfficialContribution(family, api, mode) {
  const source = fs.readFileSync(new URL(`../../../node_modules/monaco-editor/esm/vs/language/${family}/monaco.contribution.js`, import.meta.url), 'utf8')
    .replace(/^import .*;$/gm, '').replace(/export \{[\s\S]*?\};/g, '').replace(/import\("([^\"]+)"\)/g, 'importModule("$1")');
  class Emitter {
    event() { return { dispose() {} }; }
    fire() {}
  }
  vm.runInNewContext(source, { monaco_editor_core_star: { languages: api, Emitter }, importModule: async () => mode });
}

for (const [family, ids, methods] of [
  ['json', ['json'], ['setupMode']],
  ['typescript', ['typescript', 'javascript'], ['setupTypeScript', 'setupJavaScript']],
  ['css', ['css', 'scss', 'less'], ['setupMode', 'setupMode', 'setupMode']],
  ['html', ['html', 'handlebars', 'razor'], ['setupMode', 'setupMode', 'setupMode']],
]) {
  test(`official ${family} contribution activates concurrent first languages once after a delayed import`, async () => {
    const fake = languageApi();
    const original = fake.api.onLanguage;
    const replay = installLanguageReplay(fake.api, ids);
    const gate = deferred();
    const activated = [];
    let imports = 0;
    const mode = Object.fromEntries([...new Set(methods)].map((method) => [method, (defaults) => {
      const id = defaults.languageId ?? (method === 'setupTypeScript' ? 'typescript' : 'javascript');
      activated.push(id);
    }]));
    const resources = registerLanguageResources({ languages: fake.api,
      definitions: ids.map((id) => ({ id })),
      services: [{ ids, load: async () => {
        imports++;
        await gate.promise;
        loadOfficialContribution(family, fake.api, mode);
      } }],
    });
    ids.forEach((id) => fake.request(id));
    await Promise.resolve();
    assert.equal(imports, 1);
    gate.resolve();
    await Promise.all(ids.map((id) => resources.load(id)));
    assert.deepEqual(activated.sort(), [...ids].sort());
    ids.forEach((id) => fake.request(id));
    assert.equal(activated.length, ids.length);
    resources.dispose();
    replay.dispose();
    assert.equal(fake.api.onLanguage, original);
  });
}

test('TS loaded first leaves JS listening until its later first use, including a closed TS model', async () => {
  const fake = languageApi();
  const replay = installLanguageReplay(fake.api, ['typescript', 'javascript']);
  const gate = deferred();
  const activated = [];
  const resources = registerLanguageResources({ languages: fake.api,
    definitions: [{ id: 'typescript' }, { id: 'javascript' }],
    services: [{ ids: ['typescript', 'javascript'], load: async () => {
      await gate.promise;
      loadOfficialContribution('typescript', fake.api, {
        setupTypeScript: () => activated.push('typescript'), setupJavaScript: () => activated.push('javascript'),
      });
    } }],
  });
  fake.request('typescript');
  // Closing or changing a model cannot erase Monaco's first-language event.
  fake.request('plaintext');
  gate.resolve();
  await resources.load('typescript');
  assert.deepEqual(activated, ['typescript']);
  fake.request('javascript');
  await Promise.resolve();
  assert.deepEqual(activated, ['typescript', 'javascript']);
  resources.dispose();
  replay.dispose();
});

test('disposing replay removes pending native listeners and restores the public API', () => {
  const fake = languageApi();
  const original = fake.api.onLanguage;
  const replay = installLanguageReplay(fake.api, ['typescript', 'javascript']);
  let calls = 0;
  fake.api.onLanguage('javascript', () => { calls++; });
  replay.dispose();
  replay.dispose();
  fake.request('javascript');
  assert.equal(calls, 0);
  assert.equal(fake.api.onLanguage, original);
});

test('replay activates a language already present in a model before installation', () => {
  const fake = languageApi();
  fake.request('json');
  const replay = installLanguageReplay(fake.api, ['json'], ['json']);
  let calls = 0;
  const subscription = fake.api.onLanguage('json', () => { calls++; });
  subscription.dispose();
  assert.equal(calls, 1);
  replay.dispose();
});

test('reinstalling resources keeps the existing language metadata registration', () => {
  const fake = languageApi();
  const existing = { id: 'javascript', aliases: ['JavaScript'] };
  fake.api.register(existing);
  fake.api.getLanguages = () => [...fake.registered.values()];
  const resources = registerLanguageResources({ languages: fake.api,
    definitions: [{ id: 'javascript', aliases: ['replacement'], load: async () => ({ language: {}, conf: {} }) }],
  });
  assert.equal(fake.registered.get('javascript'), existing);
  resources.dispose();
});
