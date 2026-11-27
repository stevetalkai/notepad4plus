import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { configureJSONCSupport, isJSONCFileName, registerJSONLanguageModels } from './jsonLanguageModels.js';
import { parseJSON5Diagnostic, registerJSON5Diagnostics, validateJSON5Model } from './jsonLanguageDiagnostics.js';
import { languageForName, monacoLanguageId } from './languageCatalog.js';
import { isLargeModel, LARGE_LINE_COUNT, LARGE_TEXT_LENGTH } from './performance.js';

function model(value = '{}', language = 'json', id = 'opaque-1') {
  const contentListeners = new Set();
  return {
    text: value, language, disposed: false, uri: { toString: () => `inmemory://documents/${id}` },
    getLanguageId() { return this.language; },
    getValue() { return this.text; },
    getValueLength() { return this.text.length; },
    getLineCount() { return this.text.split('\n').length; },
    getLineMaxColumn(line) { return (this.text.split('\n')[line - 1]?.length ?? 0) + 1; },
    isDisposed() { return this.disposed; },
    onDidChangeContent(callback) {
      contentListeners.add(callback);
      return { dispose: () => contentListeners.delete(callback) };
    },
    edit(value) { this.text = value; for (const callback of [...contentListeners]) callback(); },
    get subscriptions() { return contentListeners.size; },
  };
}

function api(models) {
  const listeners = { create: new Set(), language: new Set(), dispose: new Set() };
  const markers = [];
  const subscribe = (kind, callback) => {
    listeners[kind].add(callback);
    return { dispose: () => listeners[kind].delete(callback) };
  };
  const fire = (kind, event) => { for (const callback of [...listeners[kind]]) callback(event); };
  const monaco = {
    MarkerSeverity: { Error: 8 },
    languages: { getLanguages: () => ['json', 'json5', 'plaintext'].map(id => ({ id })) },
    editor: {
      getModels: () => models,
      setModelLanguage(model, id) { model.language = id; fire('language', { model }); },
      onDidCreateModel: callback => subscribe('create', callback),
      onDidChangeModelLanguage: callback => subscribe('language', callback),
      onWillDisposeModel: callback => subscribe('dispose', callback),
      setModelMarkers: (...args) => markers.push(args),
    },
  };
  return { monaco, markers, fire, listeners };
}

function installDefaults(monaco) {
  const options = {
    allowComments: false, comments: 'error', trailingCommas: 'error',
    schemas: [{ uri: 'existing-schema', fileMatch: ['other.json'], schema: { type: 'object' } }],
  };
  const defaults = { diagnosticsOptions: options,
    setDiagnosticsOptions(value) { this.diagnosticsOptions = value; } };
  monaco.languages.json = { jsonDefaults: defaults };
  return defaults;
}

function syncFunction(monaco) {
  const source = fs.readFileSync(new URL('./models.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/^export \{.*\};\n/gm, '').replace(/export function /g, 'function ');
  return vm.runInNewContext(`${source}\n;syncModelLanguage;`, {
    monaco, languageForName, monacoLanguageId, isLargeModel, configureJSONCSupport, isJSONCFileName,
  });
}

test('renaming and forced languages change only the JSONC scope, preserving the model and undo state', () => {
  const current = model();
  current.undoState = { edits: ['original edit'] };
  const undo = current.undoState;
  const { monaco } = api([current]);
  const defaults = installDefaults(monaco);
  const sync = syncFunction(monaco);
  sync(current, 'C:\\data\\settings.JSONC');
  assert.equal(current.jsoncDocument, true);
  assert.deepEqual(defaults.diagnosticsOptions.schemas[1].fileMatch, ['inmemory://documents/opaque-1']);
  sync(current, 'settings.json');
  assert.equal(current.jsoncDocument, false);
  assert.equal(defaults.diagnosticsOptions.schemas.length, 1);
  current.preferredLanguage = 'json5';
  sync(current, 'settings.jsonc');
  assert.equal(current.getLanguageId(), 'json5');
  assert.equal(current.jsoncDocument, false);
  current.preferredLanguage = 'plaintext';
  sync(current, 'settings.jsonc');
  assert.equal(current.getLanguageId(), 'plaintext');
  assert.equal(current.jsoncDocument, false);
  assert.equal(current.uri.toString(), 'inmemory://documents/opaque-1');
  assert.equal(current.undoState, undo);
});

test('lazy JSON defaults receive exact model scopes without loosening ordinary JSON rules', () => {
  const ordinary = model('{}', 'json', 'ordinary');
  const jsonc = model('{}', 'json', 'comments');
  jsonc.jsoncDocument = true;
  const f = api([ordinary, jsonc]);
  const support = registerJSONLanguageModels(f.monaco);
  assert.equal(configureJSONCSupport(f.monaco), false);
  const defaults = installDefaults(f.monaco);
  support.refresh();
  const options = defaults.diagnosticsOptions;
  assert.equal(options.allowComments, false);
  assert.equal(options.comments, 'error');
  assert.equal(options.trailingCommas, 'error');
  assert.deepEqual(options.schemas[1].fileMatch, ['inmemory://documents/comments']);
  f.fire('dispose', jsonc);
  assert.equal(defaults.diagnosticsOptions.schemas.length, 1);
  support.dispose();
  let installs = 0;
  support.installDiagnostics({ registerJSON5Diagnostics() { installs++; } });
  assert.equal(installs, 0);
  assert.equal(Object.values(f.listeners).every(set => set.size === 0), true);
});

test('JSON5 diagnostics preserve parser positions and skip both large-model boundaries before reading text', () => {
  assert.equal(parseJSON5Diagnostic("{key: 'value', hex:0x10, values:[Infinity,NaN,],}"), null);
  assert.deepEqual(parseJSON5Diagnostic('{ key: }'), {
    message: "JSON5: invalid character '}' at 1:8", lineNumber: 1, columnNumber: 8,
  });
  const invalid = model('{\n  key: }\n}', 'json5');
  const f = api([invalid]);
  validateJSON5Model(f.monaco, invalid);
  assert.equal(f.markers.at(-1)[2][0].startLineNumber, 2);
  assert.equal(f.markers.at(-1)[2][0].source, 'JSON5');
  for (const boundary of ['length', 'lines']) {
    const large = model('', 'json5');
    large.getValue = () => { throw new Error('large text must not be parsed'); };
    if (boundary === 'length') large.getValueLength = () => LARGE_TEXT_LENGTH + 1;
    else large.getLineCount = () => LARGE_LINE_COUNT + 1;
    validateJSON5Model(f.monaco, large);
    assert.deepEqual(f.markers.at(-1), [large, 'json5', []]);
  }
});

test('JSON5 debounce clears pending work on edits, language changes, disposal, and hot cleanup', () => {
  const current = model('{ key: }', 'json5');
  const f = api([current]);
  const timers = new Map();
  let next = 0;
  const support = registerJSON5Diagnostics(f.monaco, {
    setTimeout(callback, delay) { assert.equal(delay, 150); timers.set(++next, callback); return next; },
    clearTimeout: id => timers.delete(id),
  });
  assert.equal(current.subscriptions, 1);
  const oldCallback = timers.get(1);
  current.edit("{key: 'valid'}");
  assert.equal(timers.size, 1);
  timers.get(2)();
  assert.deepEqual(f.markers.at(-1)[2], []);
  current.edit('{ key: }');
  const beforeSwitch = timers.get(3);
  f.monaco.editor.setModelLanguage(current, 'json');
  const count = f.markers.length;
  oldCallback(); beforeSwitch();
  assert.equal(f.markers.length, count);
  assert.equal(current.subscriptions, 0);
  f.monaco.editor.setModelLanguage(current, 'json5');
  const beforeDispose = timers.get(4);
  f.fire('dispose', current);
  current.disposed = true;
  beforeDispose();
  assert.equal(current.subscriptions, 0);
  current.disposed = false;
  f.fire('create', current);
  const beforeCleanup = timers.get(5);
  support.dispose();
  const finalCount = f.markers.length;
  beforeCleanup();
  assert.equal(f.markers.length, finalCount);
  assert.equal(current.subscriptions, 0);
  assert.equal(Object.values(f.listeners).every(set => set.size === 0), true);
});
