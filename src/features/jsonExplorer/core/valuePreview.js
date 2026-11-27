// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/valuePreview.js。
// 除本来源说明外，保留原模块内容。

const IMAGE_EXTENSIONS = new Set([
  "avif",
  "bmp",
  "gif",
  "heic",
  "heif",
  "ico",
  "jpeg",
  "jpg",
  "png",
  "svg",
  "tif",
  "tiff",
  "webp",
]);

export function imagePreviewURLForJSONNode(node) {
  if (node?.type !== "string") {
    return null;
  }

  const value = String(node.value ?? "").trim();
  if (/^data:image\/[a-z0-9.+-]+[;,]/iu.test(value)) {
    return value;
  }

  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    const extension = url.pathname.split(".").pop()?.toLowerCase() || "";
    return IMAGE_EXTENSIONS.has(extension) ? value : null;
  } catch {
    return null;
  }
}
