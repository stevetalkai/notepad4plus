import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transform } from 'esbuild';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import * as icons from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';

const source = await readFile(new URL('./ScriptShareControl.jsx', import.meta.url), 'utf8');
const compiled = await transform(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
const modules = { 'react/jsx-runtime': jsx, 'lucide-react': icons,
  '../../i18n/zh-Hans.js': { t: key => key, errorMessage: error => error.code } };
const module = { exports: {} };
new vm.Script(compiled.code).runInNewContext({ module, exports: module.exports, require: id => modules[id] });
const { ScriptShareControl } = module.exports;
const system = { ready: true, targets: [{ id: 'system', titleKey: 'app.share_script' }] };
const linux = { ready: true, targets: [{ id: 'email', titleKey: 'app.script_share_email' }, { id: 'openWith', titleKey: 'app.script_share_open_with' }] };
const actions = { sharePackage() {}, retryShareTargets() {} };
const props = share => ({ share, selected: { editable: true, isEnabled: false }, actions });
const html = input => renderToStaticMarkup(React.createElement(ScriptShareControl, input));

test('Windows invokes only the system target; Linux names its two native routes and a disabled user script can still share', () => {
  const calls = [], tree = ScriptShareControl({ ...props(system), actions: { sharePackage: id => calls.push(id) } });
  assert.equal(tree.type, 'button'); assert.equal(tree.props.disabled, false); tree.props.onClick();
  assert.deepEqual(calls, ['system']);
  const rendered = html(props(linux)); assert.ok(rendered.includes('app.script_share_email'));
  assert.ok(rendered.includes('app.script_share_open_with')); assert.ok(!rendered.includes('disabled=""'));
});

test('built-in and busy controls cannot share, unavailable platforms show no fake action, and capability retry only reloads targets', () => {
  assert.ok(html({ ...props(system), selected: { editable: false } }).includes('disabled=""'));
  assert.ok(html({ ...props(linux), disabled: true }).includes('aria-disabled="true"'));
  assert.ok(html(props({ ready: true, targets: [] })).includes('disabled=""'));
  let retries = 0, shares = 0;
  const tree = ScriptShareControl({ ...props({ ready: false, error: { code: 'scriptShareUnavailable' } }),
    actions: { retryShareTargets() { retries++; }, sharePackage() { shares++; } } });
  assert.equal(tree.props.disabled, false); assert.equal(tree.props.title, 'app.script_share_retry'); tree.props.onClick();
  assert.equal(retries, 1); assert.equal(shares, 0);
});
