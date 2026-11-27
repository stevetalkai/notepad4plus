export function externalOpenFiles(raw) {
  if (!Array.isArray(raw)) throw { code: 'externalOpenUnavailable' };
  const ids = new Set();
  const files = raw.map(file => {
    if (!file || typeof file.id !== 'string' || !file.id || ids.has(file.id)
      || !['document', 'directory', 'skippedDirectory', 'scriptPackage'].includes(file.kind) || typeof file.fileName !== 'string') {
      throw { code: 'externalOpenUnavailable' };
    }
    ids.add(file.id);
    return { id: file.id, kind: file.kind, fileName: file.fileName };
  });
  // Fixed main opens ordinary files before presenting each package confirmation;
  // a lone folder becomes the workspace and folders among other items are skipped.
  const order = ['document', 'directory', 'skippedDirectory', 'scriptPackage'];
  return order.flatMap(kind => files.filter(file => file.kind === kind));
}

export async function releaseUnacceptedExternalDocument(session, file, existingIds) {
  if (file?.path && typeof file.id === 'string' && !existingIds.has(file.id) && !session.entries.has(file.id)) {
    await session.platform.releaseDocument(file.id);
  }
}
