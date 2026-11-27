import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCALE_RESOURCES } from './resources.js';
import { SUPPORTED_LOCALES, getLocalePreference, setLocale } from './localeStore.js';
import { t, tForLocale, errorMessage } from './zh-Hans.js';

const placeholders = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

test('all 11 complete resources have identical stable keys and parameter counts', () => {
  assert.equal(SUPPORTED_LOCALES.length, 11);
  assert.deepEqual(Object.keys(LOCALE_RESOURCES).sort(), SUPPORTED_LOCALES.map(({ id }) => id).sort());
  const reference = LOCALE_RESOURCES['zh-Hans'];
  const keys = Object.keys(reference).sort();
  for (const [locale, strings] of Object.entries(LOCALE_RESOURCES)) {
    assert.deepEqual(Object.keys(strings).sort(), keys, `${locale}: key set`);
    for (const key of keys) {
      assert.match(key, /^app\.[A-Za-z][\w.]*$/);
      assert.equal(typeof strings[key], 'string', `${locale}: ${key}`);
      assert.ok(strings[key].trim(), `${locale}: empty ${key}`);
      assert.deepEqual(placeholders(strings[key]), placeholders(reference[key]), `${locale}: ${key} parameters`);
      assert.doesNotMatch(strings[key], /%(?:\d+\$)?(?:@|(?:ll|l)?[du])/);
    }
  }
});

test('every application translation key in the current source has a resource', () => {
  const keys = new Set();
  const visit = folder => {
    for (const file of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, file.name);
      if (file.isDirectory()) { if (file.name !== 'i18n') visit(full); continue; }
      if (!/\.(?:js|jsx)$/.test(file.name) || file.name.endsWith('.test.js')) continue;
      const code = fs.readFileSync(full, 'utf8');
      for (const match of code.matchAll(/['"](app\.[A-Za-z][\w.]*)['"]/g)) keys.add(match[1]);
    }
  };
  visit(fileURLToPath(new URL('..', import.meta.url)));
  for (const key of keys) assert.ok(Object.hasOwn(LOCALE_RESOURCES.en, key), `Missing application key ${key}`);
});

test('explicit language translation uses that language, including placeholders and unknown keys', () => {
  const expected = { 'zh-Hans': '保存', en: 'Save', de: 'Speichern', es: 'Guardar', fr: 'Enregistrer', it: 'Salva', ja: '保存', ko: '저장', 'pt-BR': 'Salvar', ru: 'Сохранить', sv: 'Spara' };
  for (const [locale, value] of Object.entries(expected)) {
    assert.equal(tForLocale(locale, 'app.save'), value);
    assert.equal(tForLocale(locale, 'app.font_size_value', { size: 16 }).includes('16'), true);
    const stats = tForLocale(locale, 'app.selection_stats', { words: 2, count: 7 });
    assert.ok(stats.includes('2') && stats.includes('7'), locale);
    assert.doesNotMatch(stats, /\{\w+\}/);
  }
  assert.equal(tForLocale('unknown', 'app.save'), 'Save');
  assert.equal(tForLocale('de', 'app.does_not_exist'), 'app.does_not_exist');
  assert.equal(tForLocale('en', 'app.font_size_value'), '{size} pt');
  assert.equal(tForLocale('en', 'app.font_size_value', { size: 0 }), '0 pt');
  assert.equal(tForLocale('en', 'app.error.generic', { detail: '$& {literal} 中文🙂' }), 'Operation failed: $& {literal} 中文🙂');
});

test('the existing t and errorMessage entry points follow language changes and keep technical details', () => {
  const previous = getLocalePreference();
  try {
    setLocale('de');
    assert.equal(t('app.save'), 'Speichern');
    const detail = '/generated/example: denied';
    assert.equal(errorMessage({ code: 'readOnly', detail }), `${t('app.error.readOnly')}\n${detail}`);
    assert.equal(errorMessage({ code: 'unknown', detail }), t('app.error.generic', { detail }));
    setLocale('ja');
    assert.equal(t('app.save'), '保存');
    assert.equal(errorMessage(Error('generated error')), t('app.error.generic', { detail: 'generated error' }));
  } finally { setLocale(previous); }
});

test('new language descriptions and generated action labels do not reuse Chinese fallback', () => {
  // Chinese and Japanese legitimately share short labels such as 保存 and 行数.
  const prompts = ['app.close_detail', 'app.error.documentChanged', 'app.preferences_save_failed',
    'app.about_detail', 'app.auto_save_failed', 'app.error.clipboardTargetChanged'];
  for (const [locale, strings] of Object.entries(LOCALE_RESOURCES)) {
    if (locale === 'zh-Hans') continue;
    for (const key of prompts) assert.notEqual(strings[key], LOCALE_RESOURCES['zh-Hans'][key], `${locale}: Chinese fallback at ${key}`);
    if (locale !== 'en') assert.notEqual(strings['app.language_automatic'], 'Auto (By File Name)');
  }
});

test('incomplete workspace output errors explain retained files and append the cause once in every locale', () => {
  const previous = getLocalePreference();
  const key = 'app.error.workspaceCreationIncomplete';
  const detail = 'generated-copy: source changed';
  try {
    for (const { id } of SUPPORTED_LOCALES) {
      setLocale(id);
      const message = errorMessage({ code: 'workspaceCreationIncomplete', detail });
      assert.equal(message, `${tForLocale(id, key)}\n${detail}`, id);
      assert.deepEqual(placeholders(message), [], id);
      assert.equal(message.split(detail).length, 2, `${id}: cause appears once`);
      if (id !== 'zh-Hans') assert.notEqual(LOCALE_RESOURCES[id][key], LOCALE_RESOURCES['zh-Hans'][key]);
    }
  } finally { setLocale(previous); }
});

test('rename labels preserve both names and native errors append their cause without unresolved tokens', () => {
  const previous = getLocalePreference();
  const oldName = 'old 中文🙂.txt', newName = 'new "quoted".json';
  const detail = 'generated-rename: native cause';
  try {
    for (const { id } of SUPPORTED_LOCALES) {
      const renamed = tForLocale(id, 'app.renamed_placeholder_to_placeholder', { old: oldName, new: newName });
      assert.ok(renamed.includes(oldName) && renamed.includes(newName), id);
      assert.ok(renamed.indexOf(oldName) < renamed.indexOf(newName), `${id}: old/new argument order`);
      assert.deepEqual(placeholders(renamed), [], id);
      setLocale(id);
      for (const code of ['workspaceNameInvalid', 'workspaceNameExists', 'workspaceRenameUnsupported', 'workspaceRenameIncomplete']) {
        const key = `app.error.${code}`;
        assert.equal(errorMessage({ code, detail }), `${tForLocale(id, key)}\n${detail}`, `${id}: ${code}`);
        assert.deepEqual(placeholders(LOCALE_RESOURCES[id][key]), [], `${id}: ${code}`);
      }
    }
  } finally { setLocale(previous); }
});

test('trash labels preserve the affected name and failure detail in every language', () => {
  const name = 'generated "中文🙂".txt';
  const detail = 'generated-trash: permission denied';
  for (const { id } of SUPPORTED_LOCALES) {
    for (const key of ['app.save_or_close_before_moving_to_trash_placeholder',
      'app.unpin_and_close_before_moving_to_trash_placeholder', 'app.moved_to_trash_placeholder']) {
      const message = tForLocale(id, key, { name });
      assert.ok(message.includes(name), `${id}: ${key}`);
      assert.deepEqual(placeholders(message), [], `${id}: ${key}`);
    }
    const failure = tForLocale(id, 'app.delete_failed_placeholder', { detail });
    assert.ok(failure.includes(detail), id);
    assert.equal(failure.split(detail).length, 2, `${id}: failure detail once`);
    assert.deepEqual(placeholders(failure), [], id);
    for (const key of ['app.move_to_trash', 'app.close_related_tabs_before_moving_to_trash']) {
      assert.deepEqual(placeholders(LOCALE_RESOURCES[id][key]), [], `${id}: ${key}`);
    }
  }
});

test('trash platform errors explain uncertain outcomes and append technical causes once', () => {
  const previous = getLocalePreference();
  const detail = 'generated-trash: system cause';
  try {
    for (const { id } of SUPPORTED_LOCALES) {
      setLocale(id);
      for (const code of ['workspaceTrashUnavailable', 'workspaceTrashUnsupported',
        'workspaceTrashIncomplete', 'workspaceTrashExpired', 'workspaceTrashBusy']) {
        const key = `app.error.${code}`;
        assert.deepEqual(placeholders(LOCALE_RESOURCES[id][key]), [], `${id}: ${code}`);
        assert.equal(errorMessage({ code, detail }), `${tForLocale(id, key)}\n${detail}`, `${id}: ${code}`);
        if (id !== 'zh-Hans') assert.notEqual(LOCALE_RESOURCES[id][key], LOCALE_RESOURCES['zh-Hans'][key]);
      }
    }
  } finally { setLocale(previous); }
});

test('batch labels kept for the history preserve counts and explain real limits in every locale', () => {
  const mapping = JSON.parse(fs.readFileSync(new URL('./mainTranslations.json', import.meta.url), 'utf8'));
  for (const { id } of SUPPORTED_LOCALES) {
    for (const key of ['app.batch_files_placeholder', 'app.batch_diagnostics_placeholder']) {
      assert.deepEqual(placeholders(LOCALE_RESOURCES[id][key]), ['count'], `${id}: ${key}`);
      assert.ok(tForLocale(id, key, { count: 123 }).includes('123'), `${id}: ${key}`);
    }
    const key = 'app.error.workspaceBatchFileTooLarge';
    assert.equal(typeof LOCALE_RESOURCES[id][key], 'string', id);
    assert.deepEqual(placeholders(LOCALE_RESOURCES[id][key]), [], id);
    assert.equal(Object.hasOwn(mapping, key), false, id);
    assert.ok(LOCALE_RESOURCES[id][key].includes('2,000,000'), id);
    assert.equal(Object.hasOwn(mapping, 'app.batch_execution_pending'), false);
    if (id !== 'zh-Hans') {
      assert.notEqual(LOCALE_RESOURCES[id]['app.batch_execution_pending'], LOCALE_RESOURCES['zh-Hans']['app.batch_execution_pending'], id);
    }
  }
});

test('batch history templates localize data without claiming hardcoded main labels as translations', () => {
  const mapping = JSON.parse(fs.readFileSync(new URL('./mainTranslations.json', import.meta.url), 'utf8'));
  assert.equal(Object.keys(mapping).length, 1034);
  assert.deepEqual(mapping['app.dry_run_badge'], { source: 'app.dry_run_badge', params: [] });
  const bare = ['app.batch_history_reports', 'app.batch_history_reports_unavailable',
    'app.error.workspaceBatchHistory', 'app.error.workspaceBatchExportChanged'];
  for (const { id } of SUPPORTED_LOCALES) {
    for (const key of bare) {
      assert.deepEqual(placeholders(LOCALE_RESOURCES[id][key]), [], `${id}: ${key}`);
      assert.equal(Object.hasOwn(mapping, key), false, `${id}: platform attribution ${key}`);
    }
    const key = 'app.batch_history_processed_placeholder', params = { processed: 7, total: 123 };
    assert.equal(Object.hasOwn(mapping, key), false, `${id}: platform attribution ${key}`);
    assert.deepEqual(placeholders(LOCALE_RESOURCES[id][key]), Object.keys(params).sort(), `${id}: ${key}`);
    const message = tForLocale(id, key, params);
    assert.deepEqual(placeholders(message), [], `${id}: ${key}`);
    for (const value of Object.values(params)) assert.ok(message.includes(String(value)), `${id}: ${key}`);
  }
});

test('fixed one-minute and five-minute choices use main labels while the minutes template remains available', () => {
  assert.equal(tForLocale('en', 'app.auto_save_one_minute'), '1 min');
  assert.equal(tForLocale('en', 'app.auto_save_five_minutes'), '5 min');
  for (const { id } of SUPPORTED_LOCALES) {
    for (const key of ['app.auto_save_one_minute', 'app.auto_save_five_minutes']) {
      assert.deepEqual(placeholders(LOCALE_RESOURCES[id][key]), []);
    }
    assert.deepEqual(placeholders(LOCALE_RESOURCES[id]['app.auto_save_minutes']), ['minutes']);
  }
});
