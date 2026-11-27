import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOCALE_RESOURCES } from './resources.js';

const prefix = 'app.xml_validation_';
const mapping = JSON.parse(fs.readFileSync(new URL('./mainTranslations.json', import.meta.url), 'utf8'));
const platformSuffixes = ['xsd', 'dtd', 'transport_error', 'store_read_failed',
  'store_save_failed', 'store_changed', 'memory_cap'];

test('XML transport, record and allocator additions have complete translations without invented main attribution', () => {
  for (const [locale, resource] of Object.entries(LOCALE_RESOURCES)) {
    assert.equal(Object.keys(resource).filter(key => key.startsWith(prefix)).length, 34, locale);
    assert.equal(resource[`${prefix}xsd`], 'XSD');
    assert.equal(resource[`${prefix}dtd`], 'DTD');
    for (const suffix of platformSuffixes) {
      const key = prefix + suffix;
      assert.equal(Object.hasOwn(mapping, key), false, key);
      assert.equal(typeof resource[key], 'string', `${locale}: ${key}`);
      assert.ok(resource[key].trim(), `${locale}: ${key}`);
      assert.doesNotMatch(resource[key], /\{\w+\}|%(?:\d+\$)?(?:@|(?:ll|l)?[du]|f)/);
      if (locale !== 'zh-Hans' && !['xsd', 'dtd'].includes(suffix)) {
        assert.notEqual(resource[key], LOCALE_RESOURCES['zh-Hans'][key], `${locale}: ${key}`);
      }
    }
    assert.match(resource[`${prefix}memory_cap`], /128 MiB/);
  }
});

