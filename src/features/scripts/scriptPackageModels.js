// Source: fixed main AutomationSharePackage script payload and
// EditorViewModel.swift:8472–8499. Package source is never executed on import.
const categories = new Set(['general', 'extract', 'encodeDecode', 'namingStyle', 'cjkTypography', 'lineOps', 'markdown']);

export function normalizeScriptPackage(raw) {
  if (!raw || ['fileName', 'name', 'summary', 'source', 'categoryRawValue', 'exportedAt'].some(key => typeof raw[key] !== 'string')
    || !Number.isInteger(raw.schemaVersion)) throw { code: 'scriptPackageInvalid' };
  return Object.freeze({ fileName: raw.fileName, name: raw.name, summary: raw.summary, source: raw.source,
    categoryRawValue: raw.categoryRawValue, schemaVersion: raw.schemaVersion, exportedAt: raw.exportedAt,
    category: categories.has(raw.categoryRawValue) ? raw.categoryRawValue : 'general',
    previewSource: raw.source.split('\n').slice(0, 14).join('\n') });
}
