// Source: fixed main ScriptSandbox.swift:111–166. Pure guest helpers, no host IO.
function installBase64() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const at = (text, index) => apply(charCodeAt, text, [index]);
  const character = (text, index) => apply(charAt, text, [index]);
  const invalid = () => { throw new NativeError('InvalidCharacterError'); };
  function encode(value) {
    const text = NativeString(value);
    let result = '';
    for (let index = 0; index < text.length; index += 3) {
      const a = at(text, index);
      const b = index + 1 < text.length ? at(text, index + 1) : 0;
      const c = index + 2 < text.length ? at(text, index + 2) : 0;
      if (a > 255 || b > 255 || c > 255) invalid();
      result += character(alphabet, a >> 2) + character(alphabet, ((a & 3) << 4) | (b >> 4));
      result += index + 1 < text.length ? character(alphabet, ((b & 15) << 2) | (c >> 6)) : '=';
      result += index + 2 < text.length ? character(alphabet, c & 63) : '=';
    }
    return result;
  }
  function decode(value) {
    const text = NativeString(value);
    if (text.length === 0) return '';
    if (text.length < 4) invalid();
    let result = '';
    for (let index = 0; index < text.length;) {
      // Foundation accepts surplus trailing padding, unlike browser atob.
      if (character(text, index) === '=') {
        for (let rest = index; rest < text.length; rest += 1) {
          if (character(text, rest) !== '=') invalid();
        }
        if (index === 0) result = fromCharCode(0); // Foundation's "====" case.
        return result;
      }
      if (index + 4 > text.length) invalid();
      const values = emptyArray();
      let padded = false;
      for (let offset = 0; offset < 4; offset += 1) {
        const part = character(text, index + offset);
        if (part === '=') {
          if (offset < 2) invalid();
          values[offset] = 0;
          padded = true;
        } else {
          const number = apply(indexOf, alphabet, [part]);
          if (number < 0) invalid();
          values[offset] = number;
        }
      }
      result += fromCharCode((values[0] << 2) | (values[1] >> 4));
      if (character(text, index + 2) !== '=') {
        result += fromCharCode(((values[1] & 15) << 4) | (values[2] >> 2));
      }
      if (character(text, index + 3) !== '=') {
        result += fromCharCode(((values[2] & 3) << 6) | values[3]);
      }
      index += 4;
      if (padded) {
        for (let rest = index; rest < text.length; rest += 1) {
          if (character(text, rest) !== '=') invalid();
        }
        return result;
      }
    }
    return result;
  }
  define(globalThis, 'btoa', { value: encode, writable: false, configurable: false });
  define(globalThis, 'atob', { value: decode, writable: false, configurable: false });
  // QuickJS supplies the standard UTF-16 escape/unescape built-ins. Keep them,
  // as JSC does, so surrogate pairs in the original Base64 samples survive.
  if (typeof globalThis.escape !== 'function' || typeof globalThis.unescape !== 'function') {
    throw new NativeError('Required escape/unescape intrinsics are unavailable');
  }
}
