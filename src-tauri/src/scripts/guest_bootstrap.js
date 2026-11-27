// Source: fixed main ScriptSandbox.swift:68–166; additional process transport
// limits are documented in design-r07-script-runtime.md. Trusted closure only.
(function (hostCompare, hostUtf8Bytes, defaultLocale, limitsJson) {
  'use strict';
  const apply = Reflect.apply;
  const NativeString = String;
  const NativeObject = Object;
  const NativeBoolean = Boolean;
  const NativeError = Error;
  const NativeTypeError = TypeError;
  const NativeRangeError = RangeError;
  const parse = JSON.parse;
  const stringify = JSON.stringify;
  const define = Object.defineProperty;
  const freeze = Object.freeze;
  const create = Object.create;
  const setPrototype = Object.setPrototypeOf;
  const getPrototype = Object.getPrototypeOf;
  const getDescriptor = Object.getOwnPropertyDescriptor;
  const isArray = Array.isArray;
  const arrayIndexOf = Array.prototype.indexOf;
  const charCodeAt = String.prototype.charCodeAt;
  const charAt = String.prototype.charAt;
  const indexOf = String.prototype.indexOf;
  const stringReplace = String.prototype.replace;
  const slice = String.prototype.slice;
  const fromCharCode = String.fromCharCode;
  const isFiniteNumber = Number.isFinite;
  const isSafeInteger = Number.isSafeInteger;
  const abs = Math.abs;
  const limits = parse(limitsJson);
  const emptyObject = () => create(null);
  const emptyArray = () => setPrototype([], null);
  const logs = emptyArray();
  let logBytes = 0;
  let failureCode;
  function fail(code, message) {
    failureCode = code;
    throw new NativeError(message);
  }
  function utf8Bytes(text, stopAfter) {
    // UTF-8 has at least as many bytes as UTF-16 code units. Refuse long
    // primitive strings before copying them into the private Rust helper.
    // Every trusted call has stopAfter <= the fixed MAX_RESULT_BYTES.
    if (text.length > stopAfter || text.length > limits.resultBytes) return stopAfter + 1;
    return hostUtf8Bytes(text);
  }
  function logger(level) {
    return (...args) => {
      let line = '[' + level + '] ';
      for (let index = 0; index < args.length; index += 1) {
        if (index > 0) line += ' ';
        const arg = args[index];
        const text = typeof arg === 'object' ? stringify(arg) : NativeString(arg);
        // Array.join turns a stringify result of undefined into an empty entry.
        if (text !== undefined) line += text;
      }
      // Conversion above deliberately still runs once the first 200 are full.
      if (logs.length >= limits.logs) return;
      const size = utf8Bytes(line, limits.logBytes);
      if (size > limits.logBytes || logBytes + size > limits.totalLogBytes) {
        fail('scriptLogBytesExceeded', 'Captured console output exceeds its byte limit');
      }
      logs[logs.length] = line;
      logBytes += size;
    };
  }
  function formatError(error) {
    let message;
    try { message = NativeString(error); }
    catch (_) { message = 'Script threw an exception'; }
    // The worker's error frame is bounded in UTF-8 bytes, not UTF-16 units.
    // Walk at most 16000 bytes and preserve complete surrogate pairs.
    let bytes = 0;
    let end = 0;
    while (end < message.length) {
      const code = apply(charCodeAt, message, [end]);
      let units = 1;
      let size = code <= 0x7f ? 1 : code <= 0x7ff ? 2 : 3;
      if (code >= 0xd800 && code <= 0xdbff && end + 1 < message.length) {
        const next = apply(charCodeAt, message, [end + 1]);
        if (next >= 0xdc00 && next <= 0xdfff) { units = 2; size = 4; }
      }
      if (bytes + size > 16000) break;
      bytes += size;
      end += units;
    }
    message = apply(slice, message, [0, end]);
    const detail = emptyObject();
    detail.code = failureCode || 'scriptExecution';
    detail.message = message;
    const envelope = emptyObject();
    envelope.error = detail;
    return stringify(envelope);
  }
  // Modules below are inserted into this private factory before it is compiled.
  /*__GUEST_HELPERS__*/
  installBase64();
  installCollation(hostCompare, defaultLocale);
  const consoleObject = emptyObject();
  for (const level of ['log', 'warn', 'error', 'info']) consoleObject[level] = logger(level);
  define(globalThis, 'console', { value: freeze(consoleObject), writable: false, configurable: false });
  for (const prototype of [
    Function.prototype,
    getPrototype(async function () {}),
    getPrototype(function* () {}),
    getPrototype(async function* () {}),
  ]) {
    define(prototype, 'constructor', { value: undefined, writable: false, configurable: false });
  }
  for (const name of [
    'eval', 'Function', 'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource',
    'require', 'importScripts', 'process', 'Deno', 'Bun', 'load', 'std', 'os',
    '__TAURI__', '__TAURI_INTERNALS__',
  ]) define(globalThis, name, { value: undefined, writable: false, configurable: false });
  function invoke(run, contextJson) {
    if (typeof run !== 'function') fail('scriptMissingRun', 'run(ctx) is required');
    const context = parse(contextJson);
    return apply(run, undefined, [context]);
  }
  function serialize(raw) {
    const result = extract(raw);
    if (failureCode !== undefined) fail(failureCode, 'A script resource limit was exceeded');
    const envelope = emptyObject();
    envelope.raw = result;
    envelope.logs = logs;
    const json = stringify(envelope);
    if (utf8Bytes(json, limits.resultBytes) > limits.resultBytes) {
      fail('scriptResultBytesExceeded', 'Script result exceeds its transport byte limit');
    }
    return json;
  }
  const tools = emptyObject();
  tools.invoke = invoke;
  tools.serialize = serialize;
  tools.formatError = formatError;
  return freeze(tools);
})
