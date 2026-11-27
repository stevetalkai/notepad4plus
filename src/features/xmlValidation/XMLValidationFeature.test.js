import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import * as stateHelpers from './xmlValidationState.js';
import * as extensions from '../../extensions.js';

const compiled = await transform(await readFile(new URL('./XMLValidationFeature.jsx', import.meta.url), 'utf8'),
  { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
const module = { exports: {} };
const modules = { react: { ...React, useEffect() {}, useRef: value => ({ current: value }), useState: () => [true, () => {}] },
  'react/jsx-runtime': jsx, '../../i18n/zh-Hans.js': { t: key => key }, './xmlValidationState.js': stateHelpers,
  '../../extensions.js': extensions };
new vm.Script(compiled.code).runInNewContext({ module, exports: module.exports,
  require(name) { if (name.endsWith('.css')) return {}; assert.ok(name in modules); return modules[name]; } });
const { XMLValidationFeature } = module.exports;
const state = { id: 'one', connected: true, choosing: false, mode: 'syntax', phase: 'valid', error: null,
  warning: null, restoreError: null, ruleName: null, issues: [], resourcePaths: [], outsideDirectory: false };
const render = patch => renderToStaticMarkup(React.createElement(XMLValidationFeature, { state: { ...state, ...patch }, actions: {} }));

test('XML panel keeps two modes and one selected rule, offers no rule or folder choice itself and renders rule diagnostics as text', () => {
  const options = html => html.match(/<option\b/g)?.length ?? 0;
  assert.equal(options(render({})), 2);
  const local = stateHelpers.localUnreadableResources([{ url: 'https://example.com/rules.dtd', code: 'unsupported_url' },
    { url: 'file:///outside/rules.dtd', code: 'unauthorized' }, { url: 'file://remote/rules.dtd', code: 'unsupported_url' }]);
  assert.deepEqual(local.map(resource => resource.url), ['file:///outside/rules.dtd']);
  const network = render({ resourcePaths: [], phase: 'resource_failed' });
  assert.ok(!render({}).includes('xml-validation-resource-actions'));
  assert.ok(!render({}).includes('app.xml_validation_choose_rule'));
  const rule = render({ mode: 'xsd', ruleName: 'chosen.xsd', resourcePaths: local.map(resource => resource.url), outsideDirectory: true,
    issues: [{ line: 3, column: 1, file: 'file:///private/rules/other.xsd', message: '<bad>', isDocument: false }] });
  assert.equal(options(rule), 3); assert.ok(rule.includes('file:///outside/rules.dtd'));
  assert.ok(!network.includes('<ul>'));
  assert.ok(rule.includes('other.xsd:3')); assert.ok(!rule.includes('/private/rules/other.xsd'));
  assert.ok(rule.includes('&lt;bad&gt;')); assert.ok(!rule.includes('app.xml_validation_locate'));
});

test('extensions add their rule and folder controls in the two places', () => {
  extensions.registerExtension({ id: 'test', xmlValidationActions: [
    { placement: 'rule', render: ({ disabled }) => `RULE-ACTION:${disabled}` },
    { placement: 'resources', render: ({ state }) => `FOLDER-ACTION:${state.resourcePaths.length}` }] });
  assert.ok(render({}).includes('RULE-ACTION:false'));
  assert.ok(!render({}).includes('FOLDER-ACTION'));
  assert.ok(render({ resourcePaths: ['file:///outside/rules.dtd'], phase: 'resource_failed' }).includes('FOLDER-ACTION:1'));
});
