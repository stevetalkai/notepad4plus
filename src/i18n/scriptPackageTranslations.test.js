import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCALE_RESOURCES } from './resources.js';
import { tForLocale, setLocale, errorMessage } from './zh-Hans.js';
import { getLocalePreference } from './localeStore.js';

test('package confirmation and success messages preserve actual user names and filenames in all languages', () => {
  const fields = { fileName: '文件 "a" 🙂.nppscript', name: 'app.literal 个人脚本', summary: '多行\n说明🙂', category: 'unknown.中文' };
  const labels = [['share_package_file_label', 'fileName'], ['share_package_name_label', 'name'],
    ['share_package_summary_label', 'summary'], ['share_package_category_label', 'category'],
    ['imported_script_placeholder', 'name'], ['exported_to_placeholder', 'fileName']];
  for (const locale of Object.keys(LOCALE_RESOURCES)) for (const [key, field] of labels) {
    const message = tForLocale(locale, `app.${key}`, fields);
    assert.equal(message.split(fields[field]).length, 2, `${locale}: ${key}`);
    assert.doesNotMatch(message, /\{\w+\}/);
  }
});

test('package errors and confirmation labels exist with complete parameters in all languages', () => {
  const codes = ['Invalid', 'Unsupported', 'Read', 'Write', 'TooLarge', 'Changed', 'Unavailable', 'UserOnly'];
  const previous = getLocalePreference(), detail = 'generated-package: file changed';
  try {
    for (const [locale, strings] of Object.entries(LOCALE_RESOURCES)) {
      setLocale(locale);
      for (const suffix of codes) {
        const code = `scriptPackage${suffix}`, key = `app.error.${code}`;
        assert.ok(strings[key]?.trim(), `${locale}: ${key}`);
        assert.equal(errorMessage({ code, detail }), `${strings[key]}\n${detail}`);
        assert.doesNotMatch(strings[key], /\{\w+\}/);
        if (locale !== 'zh-Hans') assert.notEqual(strings[key], LOCALE_RESOURCES['zh-Hans'][key]);
      }
      for (const key of ['app.import_action', 'app.share_package_import_title', 'app.share_package_type_script'])
        assert.ok(strings[key]?.trim(), `${locale}: ${key}`);
    }
  } finally { setLocale(previous); }
});
