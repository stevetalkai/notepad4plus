// Source: fixed main PluginRegistry.swift:623/645. An ICU-backed localeCompare
// helper; it does not claim to implement the complete Intl namespace.
function installCollation(hostCompare, defaultLocale) {
  function choice(value, fallback, allowed) {
    if (value === undefined) return fallback;
    const text = NativeString(value);
    if (apply(arrayIndexOf, allowed, [text]) < 0) throw new NativeRangeError('Invalid collation option');
    return text;
  }
  function localeCompare(other, locales, options) {
    if (this === null || this === undefined) throw new NativeTypeError('Invalid string receiver');
    const left = NativeString(this);
    const right = NativeString(other);
    if (utf8Bytes(left, 1048576) > 1048576 || utf8Bytes(right, 1048576) > 1048576) {
      throw new NativeRangeError('Text comparison exceeds 1 MiB per string');
    }
    let locale = defaultLocale;
    if (locales !== undefined) {
      if (typeof locales === 'string') locale = locales;
      else if (isArray(locales)) {
        if (locales.length > 32) throw new NativeRangeError('Too many comparison locales');
        for (let index = 0; index < locales.length; index += 1) {
          const entry = locales[index];
          if (typeof entry !== 'string') throw new NativeTypeError('Invalid comparison locale');
          hostCompare('', '', entry, false, 'variant', 'false', false);
          if (index === 0) locale = entry;
        }
      } else throw new NativeTypeError('Invalid comparison locales');
    }
    if (locale.length > 128) throw new NativeRangeError('Invalid comparison locale');
    const settings = options === undefined ? emptyObject() : NativeObject(options);
    if (options === null) throw new NativeTypeError('Invalid comparison options');
    const usage = choice(settings.usage, 'sort', ['sort']);
    const matcher = choice(settings.localeMatcher, 'best fit', ['lookup', 'best fit']);
    // Both matcher spellings use ICU locale fallback. The host receives only
    // primitive strings/booleans, never the options object or a script object.
    void usage; void matcher;
    const sensitivity = choice(settings.sensitivity, 'variant', ['base', 'accent', 'case', 'variant']);
    const caseFirst = choice(settings.caseFirst, 'false', ['upper', 'lower', 'false']);
    const numericValue = settings.numeric;
    const punctuationValue = settings.ignorePunctuation;
    const numeric = numericValue === undefined ? false : NativeBoolean(numericValue);
    const ignorePunctuation = punctuationValue === undefined ? false : NativeBoolean(punctuationValue);
    return hostCompare(left, right, locale, numeric, sensitivity, caseFirst, ignorePunctuation);
  }
  define(NativeString.prototype, 'localeCompare', {
    value: localeCompare, writable: false, configurable: false,
  });
}
