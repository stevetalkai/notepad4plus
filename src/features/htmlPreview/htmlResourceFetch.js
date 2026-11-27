// Resource availability for the original checker without exposing the preview
// folder to cross-origin fetch: each HEAD becomes a native existence check of
// the same relative path in the saved document's folder.
export function createHTMLResourceFetch({ platform, documentId, baseURL, makeRequestId = () => crypto.randomUUID() }) {
  if (!documentId || !baseURL || typeof platform?.checkMarkdownLocalResources !== 'function') return undefined;
  const root = new URL(baseURL);
  return async (url, { signal } = {}) => {
    if (signal?.aborted) { const error = new Error('Aborted'); error.name = 'AbortError'; throw error; }
    const target = new URL(url);
    if (!target.pathname.startsWith(root.pathname)) return { ok: false, status: 403 };
    const reference = target.pathname.slice(root.pathname.length), requestId = makeRequestId();
    const response = await platform.checkMarkdownLocalResources({ documentId, requestId, references: [reference] });
    const status = response?.requestId === requestId ? response.results?.[0]?.status : null;
    if (signal?.aborted) { const error = new Error('Aborted'); error.name = 'AbortError'; throw error; }
    if (status === 200 || status === 403 || status === 404) return { ok: status === 200, status };
    throw new Error('Resource metadata unavailable');
  };
}
