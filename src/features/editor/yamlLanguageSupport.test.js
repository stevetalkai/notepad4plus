import test from 'node:test';
import assert from 'node:assert/strict';
import { activateYAMLSupport } from './yamlLanguageSupport.js';

const model = (language, length = 10) => ({ getLanguageId: () => language, getValueLength: () => length,
  getLineCount: () => 1, isDisposed: () => false });

test('YAML checking starts for open and new YAML documents, never for large ones, and stops listening on dispose', () => {
  const listeners = { create: new Set(), language: new Set() }, ensured = [];
  const existing = [model('markdown'), model('yaml', 50 * 1024 * 1024)];
  const monaco = { editor: { getModels: () => existing,
    onDidCreateModel: listener => { listeners.create.add(listener); return { dispose: () => listeners.create.delete(listener) }; },
    onDidChangeModelLanguage: listener => { listeners.language.add(listener); return { dispose: () => listeners.language.delete(listener) }; } } };
  const activation = activateYAMLSupport(monaco, { ensure: target => ensured.push(target) });
  assert.equal(ensured.length, 0, 'markdown and a large YAML file do not start it');
  listeners.create.forEach(listener => listener(model('json')));
  listeners.language.forEach(listener => listener({ model: model('yaml') }));
  listeners.create.forEach(listener => listener(model('yaml')));
  assert.deepEqual(ensured, [monaco, monaco]);
  activation.dispose();
  assert.deepEqual([listeners.create.size, listeners.language.size], [0, 0]);
});
