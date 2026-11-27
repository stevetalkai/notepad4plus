// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/renderer.js.
// Only platform adaptation: load Mermaid after finding actual diagram blocks.
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkFrontmatter from "remark-frontmatter";
import remarkMath from "remark-math";
import remarkRehype from "remark-rehype";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import rehypeSlug from "rehype-slug";
import rehypeAutolinkHeadings from "rehype-autolink-headings";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import { common as commonHighlightLanguages } from "lowlight";
import cmakeHighlightLanguage from "highlight.js/lib/languages/cmake";
import rehypeStringify from "rehype-stringify";
import { SKIP, visit } from "unist-util-visit";
import { buildMarkdownIndex, createMarkdownBlockId } from "./astIndex.js";

const BLOCK_TAGS = new Set([
  "blockquote",
  "details",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "li",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);
const RAW_HTML_STANDALONE_TAGS = new Set(["img"]);

export async function processMarkdownPreview(source, options = {}) {
  try {
    const index = buildMarkdownIndex(source);
    const html = await renderMarkdownHtml(source, options);
    return {
      html,
      blocks: index.blocks,
      diagnostics: [],
      error: null,
    };
  } catch (error) {
    return {
      html: renderMarkdownError(error),
      blocks: [],
      diagnostics: [{
        severity: "error",
        message: error instanceof Error ? error.message : String(error),
      }],
      error,
    };
  }
}

export async function renderMarkdownHtml(source, options = {}) {
  const file = await createMarkdownProcessor(options, source).process(source || "");
  return String(file);
}

export { renderMermaidDiagrams } from "./mermaidRenderer.js";

function createMarkdownProcessor(options, source = "") {
  return unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkFrontmatter, ["yaml", "toml"])
    .use(remarkMath)
    .use(remarkSourceSoftLineBreaks)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize)
    .use(rehypeSlug)
    .use(rehypeAutolinkHeadings, {
      behavior: "append",
      properties: {
        className: ["markdown-heading-anchor"],
        ariaHidden: "true",
        tabIndex: -1,
      },
      content: {
        type: "text",
        value: "#",
      },
    })
    .use(rehypeWrapMathBlocks, { source: source || "" })
    .use(rehypeKatex)
    .use(rehypeHighlight, { detect: false, ignoreMissing: true, languages: { ...commonHighlightLanguages, cmake: cmakeHighlightLanguage } })
    .use(rehypeSourceMetadata, { source: source || "" })
    .use(rehypeCodeCopyButtons, { enabled: options.enableCodeCopyButtons === true })
    .use(rehypeInteractiveTaskCheckboxes)
    .use(rehypeRewriteRelativeUrls, { baseURL: options.baseURL || "", imageURLs: options.imageURLs })
    .use(rehypeStringify);
}

function remarkSourceSoftLineBreaks() {
  return (tree) => {
    preserveSourceSoftLineBreaks(tree);
  };
}

function preserveSourceSoftLineBreaks(node) {
  if (!Array.isArray(node?.children)) {
    return;
  }

  for (let index = 0; index < node.children.length; index += 1) {
    const child = node.children[index];
    if (child?.type === "text" && child.value.includes("\n")) {
      const replacement = splitTextBySoftLineBreaks(child.value);
      node.children.splice(index, 1, ...replacement);
      index += replacement.length - 1;
      continue;
    }
    preserveSourceSoftLineBreaks(child);
  }
}

function splitTextBySoftLineBreaks(value) {
  const lines = String(value).split("\n");
  const nodes = [];
  lines.forEach((line, index) => {
    if (line.length > 0) {
      nodes.push({ type: "text", value: line });
    }
    if (index < lines.length - 1) {
      nodes.push({ type: "break" });
    }
  });
  return nodes;
}

function rehypeWrapMathBlocks(options = {}) {
  const source = String(options.source || "");
  return (tree) => {
    visit(tree, "element", (node, index, parent) => {
      const blockType = wrappedMathBlockType(node, source);
      if (!blockType || !Number.isInteger(index) || !Array.isArray(parent?.children)) {
        return;
      }

      parent.children[index] = {
        type: "element",
        tagName: "div",
        properties: {},
        children: [node],
        data: { markdownBlockType: blockType },
        position: node.position,
      };
      return SKIP;
    });
  };
}

function wrappedMathBlockType(node, source) {
  const classes = Array.isArray(node.properties?.className) ? node.properties.className : [];
  if (classes.includes("math-display")) {
    return "math";
  }
  if (node.tagName !== "pre") {
    return null;
  }

  const code = node.children?.find?.((child) => child.type === "element" && child.tagName === "code");
  const codeClasses = Array.isArray(code?.properties?.className) ? code.properties.className : [];
  if (!codeClasses.includes("language-math")) {
    return null;
  }

  const startOffset = node.position?.start?.offset;
  const sourceSlice = Number.isInteger(startOffset) ? source.slice(startOffset).trimStart() : "";
  return sourceSlice.startsWith("$$") ? "math" : "code";
}

function rehypeSourceMetadata(options = {}) {
  const source = String(options.source || "");
  return (tree) => {
    visit(tree, "element", (node) => {
      const position = node.position;
      if (!position?.start?.line || !position?.end?.line) {
        return;
      }
      const isBlockTag = BLOCK_TAGS.has(node.tagName);
      if (!isBlockTag && !RAW_HTML_STANDALONE_TAGS.has(node.tagName)) {
        return;
      }
      const isRawHtml = isRawHtmlPreviewBlock(node, source);
      if (!isBlockTag && !isRawHtml) {
        return;
      }

      const type = previewNodeType(node, isRawHtml);
      const startLine = position.start.line;
      const endLine = position.end.line;
      node.properties ||= {};
      node.properties.dataSourceLine = String(startLine);
      node.properties.dataSourceEndLine = String(endLine);
      node.properties.dataMdNodeType = type;
      node.properties.dataMdBlockId = createMarkdownBlockId(type, startLine, endLine);
      node.properties.className = mergeClassNames(node.properties.className, "markdown-block");
      if (type === "image") {
        node.properties.className = mergeClassNames(node.properties.className, "markdown-image-block");
      }
    });
  };
}

function rehypeCodeCopyButtons(options = {}) {
  return (tree) => {
    if (!options.enabled) {
      return;
    }

    visit(tree, "element", (node) => {
      if (node.tagName !== "pre" || !node.children?.some?.(isCodeElement)) {
        return;
      }

      node.properties ||= {};
      node.properties.className = mergeClassNames(node.properties.className, "markdown-code-block");
      node.children.unshift({
        type: "element",
        tagName: "button",
        properties: {
          type: "button",
          className: ["markdown-code-copy-button"],
          dataMarkdownCodeCopy: "true",
          ariaLabel: "Copy code",
          title: "Copy code",
        },
        children: [{ type: "text", value: "Copy" }],
      });
    });
  };
}

function isCodeElement(node) {
  return node?.type === "element" && node.tagName === "code";
}

function rehypeRewriteRelativeUrls(options = {}) {
  const baseURL = options.baseURL || "";
  // Markdown encodes spaces/non-ASCII names while HTML image sources may remain decoded.
  // Match the original reference, before URL resolution can erase parent directories.
  const imageURLs = new Map(Object.entries(options.imageURLs || {}).map(([reference, url]) => [
    decodedImageReference(reference), url,
  ]));
  return (tree) => {
    if (!baseURL && imageURLs.size === 0) return;

    visit(tree, "element", (node) => {
      if (!node.properties) return;
      if (node.tagName === "img" && typeof node.properties.src === "string") {
        node.properties.src = imageURLs.get(decodedImageReference(node.properties.src))
          || rewriteRelativeURL(node.properties.src, baseURL);
      }
      if (node.tagName === "a" && typeof node.properties.href === "string") {
        node.properties.href = rewriteRelativeURL(node.properties.href, baseURL, { keepHashOnly: true });
      }
    });
  };
}

function decodedImageReference(value) {
  const reference = String(value || "").trim();
  try {
    return decodeURI(reference);
  } catch {
    return reference;
  }
}

function rehypeInteractiveTaskCheckboxes() {
  return (tree) => {
    visit(tree, "element", (node) => {
      if (node.tagName !== "input" || node.properties?.type !== "checkbox") {
        return;
      }

      node.properties ||= {};
      delete node.properties.disabled;
      node.properties.dataMarkdownTaskCheckbox = "true";
      node.properties.className = mergeClassNames(node.properties.className, "markdown-task-checkbox");
      node.properties.ariaLabel = node.properties.checked ? "Mark task incomplete" : "Mark task complete";
    });
  };
}

function rewriteRelativeURL(value, baseURL, options = {}) {
  const raw = String(value || "").trim();
  if (!raw || (options.keepHashOnly && raw.startsWith("#"))) {
    return value;
  }
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) {
    return value;
  }

  try {
    return new URL(raw, baseURL).href;
  } catch {
    return value;
  }
}

function previewNodeType(node, isRawHtml) {
  if (typeof node.data?.markdownBlockType === "string") return node.data.markdownBlockType;
  if (isRawHtml) return "html";
  if (/^h[1-6]$/.test(node.tagName)) return "heading";
  if (node.tagName === "hr") return "thematicBreak";
  if (node.tagName === "pre") {
    const code = node.children?.find?.((child) => child.type === "element" && child.tagName === "code");
    const classes = code?.properties?.className || [];
    return Array.isArray(classes) && classes.includes("language-mermaid") ? "mermaid" : "code";
  }
  if (node.tagName === "table") return "table";
  if (node.tagName === "blockquote") return "blockquote";
  if (node.tagName === "ul" || node.tagName === "ol") return "list";
  if (node.tagName === "li" && containsFootnoteBackref(node)) return "footnote";
  if (node.tagName === "p" && isStandalonePreviewImage(node)) return "image";
  if (node.tagName === "p" && isStandalonePreviewLink(node)) return "link";
  return "paragraph";
}

function isRawHtmlPreviewBlock(node, source) {
  const startOffset = node.position?.start?.offset;
  const endOffset = node.position?.end?.offset;
  if (!Number.isInteger(startOffset) || !Number.isInteger(endOffset) || endOffset <= startOffset) {
    return false;
  }

  const sourceSlice = source.slice(startOffset, endOffset);
  const tagMatch = sourceSlice.match(/^ {0,3}<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s|\/?>)/u);
  if (tagMatch) {
    return tagMatch[1].toLowerCase() === node.tagName;
  }
  return /^ {0,3}<(?:!--|!\[CDATA\[|\?|!)/u.test(sourceSlice);
}

function containsFootnoteBackref(node) {
  if (node.type === "element" && node.properties && "dataFootnoteBackref" in node.properties) {
    return true;
  }
  return Array.isArray(node.children) && node.children.some(containsFootnoteBackref);
}

function isStandalonePreviewImage(node) {
  const meaningfulChildren = (node.children || []).filter((child) => {
    return child.type !== "text" || child.value.trim().length > 0;
  });
  if (meaningfulChildren.length !== 1) return false;

  const child = meaningfulChildren[0];
  return child.type === "element" && child.tagName === "img";
}

function isStandalonePreviewLink(node) {
  const meaningfulChildren = (node.children || []).filter((child) => {
    return child.type !== "text" || child.value.trim().length > 0;
  });
  if (meaningfulChildren.length !== 1) return false;

  const child = meaningfulChildren[0];
  return child.type === "element" && child.tagName === "a";
}

function mergeClassNames(existing, next) {
  if (Array.isArray(existing)) {
    return existing.includes(next) ? existing : [...existing, next];
  }
  if (typeof existing === "string" && existing.length > 0) {
    return existing.split(/\s+/u).includes(next) ? existing : `${existing} ${next}`;
  }
  return [next];
}

function renderMarkdownError(error) {
  const message = escapeHtml(error instanceof Error ? error.message : String(error));
  return `<div class="preview-error">Markdown render failed: ${message}</div>`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
