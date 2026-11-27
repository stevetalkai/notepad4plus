// Source: fixed main ScriptSandbox.swift:301–499 and source-r07-protocol.md.
// Read only recognized fields; never stringify the returned script object.
// JSC toDictionary includes enumerable inherited fields and function objects.
// Look up only the recognized property instead of enumerating unrelated keys.
function own(object, key) {
  for (let current = object; current !== null; current = getPrototype(current)) {
    const descriptor = getDescriptor(current, key);
    if (descriptor !== undefined) return descriptor.enumerable ? object[key] : undefined;
  }
  return undefined;
}
const isObject = value => value !== null && (typeof value === 'object' || typeof value === 'function');
const isRecord = value => isObject(value) && !isArray(value);
const foundationTrim = value => apply(stringReplace, value, [/^[\p{White_Space}\u200B]+|[\p{White_Space}\u200B]+$/gu, '']);
function textField(source, target, key) {
  const value = own(source, key);
  if (typeof value === 'string') target[key] = value;
}
function summaryField(source, target) {
  const summary = own(source, 'summary');
  if (typeof summary === 'string') {
    target.summary = summary;
  } else if (isRecord(summary)) {
    const title = own(summary, 'title');
    if (typeof title !== 'string' || foundationTrim(title).length === 0) return;
    const result = emptyObject();
    result.title = title;
    textField(summary, result, 'detail');
    target.summary = result;
  }
}
function coordinate(source, target, key) {
  const value = own(source, key);
  if (typeof value === 'number') {
    if (!isFiniteNumber(value) || abs(value) > limits.safeInteger) {
      fail('scriptUnsafeNumber', 'Diagnostic positions must be finite, safely representable numbers');
    }
    target[key] = value;
  } else if (typeof value === 'string' || typeof value === 'boolean') {
    target[key] = value;
  }
}
function diagnosticsField(source, target) {
  const diagnostics = own(source, 'diagnostics');
  if (!isArray(diagnostics)) return;
  const count = diagnostics.length;
  if (!isSafeInteger(count) || count < 0) fail('scriptUnsafeNumber', 'Invalid diagnostics length');
  const first = emptyArray();
  // A bad entry anywhere invalidates the array, including entries after 2000.
  // Only the first 2000 objects have their recognized fields read.
  for (let index = 0; index < count; index += 1) {
    const entry = diagnostics[index];
    if (!isRecord(entry)) return;
    if (index < limits.diagnostics) first[index] = entry;
  }
  const result = emptyArray();
  for (let index = 0; index < first.length; index += 1) {
    const sourceEntry = first[index];
    const entry = emptyObject();
    coordinate(sourceEntry, entry, 'line');
    coordinate(sourceEntry, entry, 'startColumn');
    coordinate(sourceEntry, entry, 'endColumn');
    textField(sourceEntry, entry, 'id');
    textField(sourceEntry, entry, 'severity');
    textField(sourceEntry, entry, 'message');
    textField(sourceEntry, entry, 'excerpt');
    result[index] = entry;
  }
  target.diagnostics = result;
}
function extract(raw) {
  if (typeof raw === 'string') return raw;
  if (!isObject(raw)) fail('scriptInvalidReturnValue', 'run(ctx) must return text or a result object');
  // Rust checks the real Promise internal state before extraction. An unrelated
  // getter named "then" is not a recognized return field and must not be read.
  const result = emptyObject();
  const legacyText = own(raw, 'text');
  if (typeof legacyText === 'string') {
    result.text = legacyText;
    // Legacy top-level text takes priority; mode/status/transform are not read.
  } else {
    textField(raw, result, 'mode');
    textField(raw, result, 'status');
    const transform = own(raw, 'transform');
    if (isRecord(transform)) {
      const transformed = emptyObject();
      textField(transform, transformed, 'text');
      textField(transform, transformed, 'selection');
      result.transform = transformed;
    }
  }
  textField(raw, result, 'selection');
  summaryField(raw, result);
  diagnosticsField(raw, result);
  textField(raw, result, 'copyText');
  return result;
}
