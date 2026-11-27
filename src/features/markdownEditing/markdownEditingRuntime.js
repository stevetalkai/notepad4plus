// Loaded only after a real Markdown primary document has been captured.
export async function loadMarkdownEditingRuntime() {
  const [actions, ast] = await Promise.all([import('./core/index.js'), import('../markdownPreview/core/astIndex.js')]);
  return { ...actions, ...ast };
}
