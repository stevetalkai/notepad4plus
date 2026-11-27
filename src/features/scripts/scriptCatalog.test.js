import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  SCRIPT_CATEGORIES, SCRIPT_PLUGINS, SCRIPT_CATALOG_SOURCE, DEFAULT_SCRIPT_ID,
} from './scriptCatalog.js';
import { LOCALE_RESOURCES } from '../../i18n/resources.js';
import { tForLocale } from '../../i18n/translate.js';

const placeholders = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

test('catalog has the fixed 46 built-ins and the original initially selected draft', () => {
  assert.equal(SCRIPT_CATALOG_SOURCE, 'de52d6964f6fe4254d6d852ae4e07829a6ee6ac0');
  assert.equal(DEFAULT_SCRIPT_ID, 'user.custom.current-file');
  assert.equal(SCRIPT_PLUGINS.length, 47);
  assert.equal(new Set(SCRIPT_PLUGINS.map(plugin => plugin.id)).size, 47);
  const draft = SCRIPT_PLUGINS[0];
  assert.equal(draft.id, DEFAULT_SCRIPT_ID);
  assert.equal(draft.editable, true);
  assert.equal(draft.category, 'general');
  assert.match(draft.source, /new RegExp\("foo", "g"\), "bar"/);
  for (const plugin of SCRIPT_PLUGINS.slice(1)) {
    assert.match(plugin.id, /^builtin\./);
    assert.equal(plugin.editable, false, plugin.id);
    assert.deepEqual(Object.keys(plugin).sort(),
      ['id', 'nameKey', 'summaryKey', 'category', 'source', 'editable'].sort());
    assert.match(plugin.source, /function run\(ctx\)/, plugin.id);
  }
});

test('catalog categories retain the seven original IDs, labels, order, and assignments', () => {
  assert.deepEqual(SCRIPT_CATEGORIES, [
    { id: 'general', titleKey: 'app.script_category_general' },
    { id: 'extract', titleKey: 'app.script_category_extract' },
    { id: 'encodeDecode', titleKey: 'app.script_category_encode_decode' },
    { id: 'namingStyle', titleKey: 'app.script_category_naming_style' },
    { id: 'cjkTypography', titleKey: 'app.script_category_cjk_typography' },
    { id: 'lineOps', titleKey: 'app.script_category_line_ops' },
    { id: 'markdown', titleKey: 'app.script_category_markdown' },
  ]);
  const counts = Object.fromEntries(SCRIPT_CATEGORIES.map(({ id }) => [id, 0]));
  for (const plugin of SCRIPT_PLUGINS.slice(1)) counts[plugin.category] += 1;
  assert.deepEqual(Object.values(counts), [20, 6, 6, 4, 4, 4, 2]);
});

test('catalog data is immutable while consumers can copy the draft for editing', () => {
  assert.ok(Object.isFrozen(SCRIPT_CATEGORIES) && Object.isFrozen(SCRIPT_PLUGINS));
  for (const record of [...SCRIPT_CATEGORIES, ...SCRIPT_PLUGINS]) assert.ok(Object.isFrozen(record));
  assert.throws(() => { SCRIPT_PLUGINS[0].source = 'changed'; }, TypeError);
  const editable = { ...SCRIPT_PLUGINS[0], source: 'user changed source' };
  assert.notEqual(editable.source, SCRIPT_PLUGINS[0].source);
});

test('bundled sources keep escapes, parameters, source reports and dynamic RegExp intact', () => {
  const plugin = id => SCRIPT_PLUGINS.find(item => item.id === `builtin.${id}`);
  assert.ok(plugin('trim-trailing-whitespace').source.includes('/[ \\t]+$/gm'));
  assert.ok(plugin('normalize-eol').source.includes('/\\r\\n|\\r|\\n/g'));
  assert.ok(plugin('split-items-into-lines').source.includes('ctx.params.separator'));
  assert.ok(plugin('sort-lines-asc').source.includes('localeCompare(b, undefined'));
  assert.ok(plugin('xiaohongshu-copy-cleanup').source.includes('summary:'));
  assert.ok(plugin('unicode-unescape').source.includes('String.fromCodePoint'));
  assert.ok(plugin('wrap-code-fence').source.includes('ctx.language'));
});

test('all catalog names, summaries and category labels are translated in eleven languages', () => {
  const keys = [...SCRIPT_CATEGORIES.map(({ titleKey }) => titleKey),
    ...SCRIPT_PLUGINS.flatMap(({ nameKey, summaryKey }) => [nameKey, summaryKey])];
  for (const [locale, strings] of Object.entries(LOCALE_RESOURCES)) {
    for (const key of keys) {
      assert.match(key, /^app\.[a-z][a-z0-9_]*$/);
      assert.equal(typeof strings[key], 'string', `${locale}: ${key}`);
      assert.ok(strings[key].trim(), `${locale}: ${key}`);
      assert.deepEqual(placeholders(strings[key]), []);
    }
  }
  assert.equal(Object.keys(LOCALE_RESOURCES).length, 11);
});

test('report location and status parameters use original argument names without missing tokens', () => {
  for (const locale of Object.keys(LOCALE_RESOURCES)) {
    const location = tForLocale(locale, 'app.line_placeholder_col_placeholder', { line: 7, start: 3, end: 9 });
    assert.ok(location.includes('7') && location.includes('3') && location.includes('9'), locale);
    const result = tForLocale(locale, 'app.script_results_placeholder', { mode: 'MODE' });
    assert.ok(result.includes('MODE'), locale);
    const run = tForLocale(locale, 'app.run_script_placeholder', { name: 'SCRIPT 中文🙂' });
    assert.ok(run.includes('SCRIPT 中文🙂'), locale);
    for (const text of [location, result, run]) assert.deepEqual(placeholders(text), []);
  }
});

test('platform-only script errors have eleven translations and no false main attribution', () => {
  const mappings = JSON.parse(fs.readFileSync(new URL('../../i18n/mainTranslations.json', import.meta.url), 'utf8'));
  const keys = ['scriptSourceTooLarge', 'scriptInputTooLarge', 'scriptOutputTooLarge',
    'scriptSourceBytesExceeded', 'scriptRequestBytesExceeded', 'scriptResultBytesExceeded',
    'scriptLogBytesExceeded', 'scriptAsync', 'scriptUnsafeNumber', 'scriptInvalidLocale',
    'scriptInvalidContext', 'scriptInvalidResult', 'scriptTransport', 'scriptInvalidCommand',
    'scriptRestrictedCapability', 'scriptUnsupportedSyntax', 'scriptRuntime', 'scriptExecution',
    'scriptTimeout', 'scriptResultTimeout', 'scriptStartupTimeout', 'scriptCancelled',
    'scriptBusy', 'scriptClosed', 'scriptRunMissing', 'scriptState', 'scriptProcess',
    'scriptProcessLimit', 'scriptPermission', 'scriptMessageBytesExceeded', 'scriptStderrBytesExceeded',
    'scriptPreviewReady', 'scriptApplied'].map(code => `app.error.${code}`);
  keys.push('app.error.scriptInputChanged', 'app.error.scriptFailed', 'app.error.scriptUnavailable');
  keys.push('app.script_context_hint', 'app.script_feature_pending', 'app.script_result_stale',
    'app.script_original_text', 'app.script_modified_text', 'app.script_source', 'app.script_stopping');
  for (const key of keys) {
    assert.equal(mappings[key], undefined, key);
    for (const [locale, strings] of Object.entries(LOCALE_RESOURCES)) {
      assert.equal(typeof strings[key], 'string', `${locale}: ${key}`);
      assert.ok(strings[key].trim(), `${locale}: ${key}`);
      assert.deepEqual(placeholders(strings[key]), [], `${locale}: ${key}`);
      if (locale !== 'zh-Hans') assert.notEqual(strings[key], LOCALE_RESOURCES['zh-Hans'][key]);
    }
  }
});

test('every dynamic frontend script error and notice code has a resource in all eleven languages', () => {
  const directory = new URL('.', import.meta.url);
  const codes = new Set();
  for (const filename of fs.readdirSync(directory)) {
    if (!filename.endsWith('.js') || filename.endsWith('.test.js') || filename === 'scriptTestSupport.js') continue;
    const source = fs.readFileSync(new URL(filename, directory), 'utf8');
    // Includes code:'script...', conditional notice branches, and scriptError's
    // default code. t(`app.error.${code}`) is invisible to literal-key scans.
    // scriptId is the original sample's data field, not an error code. Keep
    // conditional values followed by ':' (for example scriptPreviewReady).
    for (const match of source.matchAll(/['"](script[A-Z][A-Za-z]+)['"]/g)) {
      if (match[1] !== 'scriptId') codes.add(match[1]);
    }
  }
  for (const required of ['scriptSelectionRequired', 'scriptInputChanged', 'scriptFailed',
    'scriptUnavailable', 'scriptPreviewReady', 'scriptNoTextChange',
    'scriptAnalysisCompleted', 'scriptApplied', 'scriptCancelled']) {
    assert.ok(codes.has(required), `Dynamic code scan missed ${required}`);
  }
  for (const code of codes) {
    const key = `app.error.${code}`;
    for (const [locale, strings] of Object.entries(LOCALE_RESOURCES)) {
      assert.ok(Object.hasOwn(strings, key), `${locale}: missing dynamic code ${code}`);
      assert.ok(strings[key].trim(), `${locale}: empty dynamic code ${code}`);
      assert.deepEqual(placeholders(strings[key]), [], `${locale}: dynamic code ${code}`);
      assert.equal(tForLocale(locale, key), strings[key]);
    }
  }
});

test('character, byte, and cancellation messages describe separate actual limits and outcomes', () => {
  for (const strings of Object.values(LOCALE_RESOURCES)) {
    for (const [code, limit] of [['scriptSourceTooLarge', '24000'], ['scriptInputTooLarge', '3000000'], ['scriptOutputTooLarge', '6000000']]) {
      assert.ok(strings[`app.error.${code}`].includes(limit));
      assert.doesNotMatch(strings[`app.error.${code}`], /MiB|KiB/);
    }
    for (const [code, unit] of [['scriptSourceBytesExceeded', '1 MiB'], ['scriptRequestBytesExceeded', '32 MiB'], ['scriptResultBytesExceeded', '64 MiB']]) {
      assert.ok(strings[`app.error.${code}`].includes(unit));
      assert.doesNotMatch(strings[`app.error.${code}`], /6000000/);
    }
    assert.ok(strings['app.error.scriptLogBytesExceeded'].includes('64 KiB'));
    assert.ok(strings['app.error.scriptLogBytesExceeded'].includes('1 MiB'));
    assert.ok(strings['app.script_context_hint'].includes('ctx.text'));
    assert.ok(strings['app.script_context_hint'].includes('ctx.selection'));
    assert.ok(strings['app.script_context_hint'].includes('api'));
    for (const missing of ['filePath', 'ctx.language', 'encoding', 'lineCount']) {
      assert.ok(!strings['app.script_context_hint'].includes(missing));
    }
  }
  assert.doesNotMatch(LOCALE_RESOURCES.en['app.error.scriptTimeout'], /roll.?back/i);
  assert.match(LOCALE_RESOURCES.en['app.error.scriptCancelled'], /not applied/);
});

