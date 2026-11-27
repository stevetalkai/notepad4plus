let owner = null;
const pending = new Set();
const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

export function cancelYAMLSchemaRequests() {
  for (const request of pending) request.abort();
}

export function registerYAMLSchemaRequester(request) {
  cancelYAMLSchemaRequests();
  const next = { request }; owner = next;
  return () => {
    if (owner !== next) return;
    owner = null; cancelYAMLSchemaRequests();
  };
}

export async function requestYAMLSchemaText(url, { signal } = {}) {
  if (!owner) throw new Error('remote-disabled');
  if (signal?.aborted) throw abortError();
  const captured = owner, request = new AbortController();
  const abort = () => request.abort();
  signal?.addEventListener('abort', abort, { once: true }); pending.add(request);
  try {
    const result = await captured.request(url, { signal: request.signal });
    if (request.signal.aborted || owner !== captured) throw abortError();
    return result;
  } finally {
    pending.delete(request); signal?.removeEventListener('abort', abort);
  }
}
