const BATCH_SIZE = 256;
const aborted = signal => {
  if (!signal?.aborted) return;
  const error = new Error('Aborted'); error.name = 'AbortError'; throw error;
};
function metadataResults(value, requestId, references) {
  if (!value || value.requestId !== requestId || typeof value.available !== 'boolean' || !Array.isArray(value.results)) return null;
  if (!value.available) return value.results.length === 0 ? { available: false, results: new Map() } : null;
  if (value.results.length !== references.length) return null;
  const expected = new Set(references), results = new Map();
  for (const item of value.results) {
    if (!item || !expected.has(item.reference) || results.has(item.reference) || ![200, 403, 404, null].includes(item.status)
      || !(item.code === null || typeof item.code === 'string')) return null;
    results.set(item.reference, item);
  }
  return { available: true, results };
}

// The original Markdown collector remains in diagnostics.js. This adapter
// probes only those references against a registered native document, in small
// batches so cancellation stops further metadata requests.
export function createLocalResourceMetadataProbe({ platform, documentId, path, makeRequestId = () => crypto.randomUUID() }) {
  return async (resources, signal) => {
    aborted(signal);
    if (!path || typeof platform?.checkMarkdownLocalResources !== 'function') return { available: false, results: new Map() };
    const references = [...new Set(resources.map(resource => resource.url))], results = new Map();
    for (let offset = 0; offset < references.length; offset += BATCH_SIZE) {
      aborted(signal);
      const batch = references.slice(offset, offset + BATCH_SIZE), requestId = makeRequestId();
      let accepted;
      try {
        const response = await platform.checkMarkdownLocalResources({ documentId, requestId, references: batch });
        aborted(signal); accepted = metadataResults(response, requestId, batch);
      } catch (error) {
        if (error?.name === 'AbortError' || signal?.aborted) throw error;
        if (error?.code === 'desktopRequired') return { available: false, results: new Map() };
      }
      aborted(signal);
      if (accepted?.available === false) return accepted;
      for (const reference of batch) results.set(reference, accepted?.results.get(reference) ?? { reference, status: null, code: 'metadata_failed' });
    }
    return { available: true, results };
  };
}
