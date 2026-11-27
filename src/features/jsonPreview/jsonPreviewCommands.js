export function isJSONPreviewFocused(root = globalThis.document) {
  return !!root?.activeElement?.closest?.('.json-preview-pane');
}
