// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/previewSupport.js.
export function buildHtmlPreviewSrcDoc(text, baseURL = "") {
  const baseTag = baseURL ? `<base href="${escapeHtmlAttribute(baseURL)}">` : "";
  if (!baseTag) {
    return text;
  }

  if (/<head\b[^>]*>/i.test(text)) {
    return text.replace(/<head\b([^>]*)>/i, `<head$1>${baseTag}`);
  }

  if (/<html\b[^>]*>/i.test(text)) {
    return text.replace(/<html\b([^>]*)>/i, `<html$1><head>${baseTag}</head>`);
  }

  return `<!doctype html><html><head>${baseTag}</head><body>${text}</body></html>`;
}

function escapeHtmlAttribute(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
