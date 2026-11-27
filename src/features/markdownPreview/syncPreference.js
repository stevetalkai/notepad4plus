// Source: fixed main de52d696; preserve its Markdown behavior.
export const MARKDOWN_SYNC_STORAGE_KEY = "markdownScrollSyncEnabled";

export function readStoredMarkdownSyncEnabled(storage) {
  try {
    return storage?.getItem?.(MARKDOWN_SYNC_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

export function writeStoredMarkdownSyncEnabled(storage, enabled) {
  try {
    storage?.setItem?.(MARKDOWN_SYNC_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // 私有模式等场景下写入失败可忽略，仅丢失偏好持久化
  }
}
