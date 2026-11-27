// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/astIndex.js.
// Preserved from the original module; all production imports remain local.
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkFrontmatter from "remark-frontmatter";
import remarkMath from "remark-math";
import { toString } from "mdast-util-to-string";

const markdownParser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkFrontmatter, ["yaml", "toml"])
  .use(remarkMath);

const BLOCK_NODE_TYPES = new Set([
  "blockquote",
  "break",
  "code",
  "definition",
  "delete",
  "footnoteDefinition",
  "heading",
  "html",
  "list",
  "math",
  "mdxFlowExpression",
  "paragraph",
  "table",
  "thematicBreak",
  "toml",
  "yaml",
]);

export function parseMarkdownAst(source) {
  return markdownParser.parse(source || "");
}

export function createMarkdownBlockId(type, startLine, endLine) {
  return `md-${type}-${startLine}-${endLine}`;
}

export function buildMarkdownBlockIndex(tree) {
  const blocks = [];
  collectBlocks(tree, blocks);
  return blocks.sort((left, right) => {
    if (left.startLine !== right.startLine) return left.startLine - right.startLine;
    return left.endLine - right.endLine;
  });
}

export function buildMarkdownIndex(source) {
  const tree = parseMarkdownAst(source);
  return {
    tree,
    blocks: buildMarkdownBlockIndex(tree),
  };
}

export function findMarkdownBlockAtLine(blocks, lineNumber) {
  if (!Array.isArray(blocks) || !Number.isInteger(lineNumber)) {
    return null;
  }

  let best = null;
  for (const block of blocks) {
    if (block.startLine <= lineNumber && block.endLine >= lineNumber) {
      if (!best || (block.endLine - block.startLine) <= (best.endLine - best.startLine)) {
        best = block;
      }
    }
  }
  return best;
}

function collectBlocks(node, blocks) {
  if (!node || !Array.isArray(node.children)) {
    return;
  }

  for (const child of node.children) {
    const block = toMarkdownBlock(child);
    if (block) {
      blocks.push(block);
    }

    if (child.type === "blockquote" || child.type === "list") {
      collectBlocks(child, blocks);
    }
  }
}

function toMarkdownBlock(node) {
  const position = node?.position;
  if (!position?.start?.line || !position?.end?.line || !BLOCK_NODE_TYPES.has(node.type)) {
    return null;
  }

  const type = normalizeBlockType(node);
  const startLine = position.start.line;
  const endLine = position.end.line;
  const block = {
    id: createMarkdownBlockId(type, startLine, endLine),
    type,
    mdastType: node.type,
    startLine,
    endLine,
    startOffset: Number.isInteger(position.start.offset) ? position.start.offset : null,
    endOffset: Number.isInteger(position.end.offset) ? position.end.offset : null,
    actions: [],
    diagnostics: [],
  };

  if (node.type === "heading") {
    block.depth = node.depth;
    block.title = toString(node);
  }
  if (node.type === "code") {
    block.language = node.lang || "";
  }
  if (type === "image") {
    const image = node.children?.find?.((child) => child.type === "image" || child.type === "imageReference");
    block.alt = image?.alt || "";
    block.url = image?.url || "";
  }
  if (type === "link") {
    const link = node.children?.find?.((child) => child.type === "link" || child.type === "linkReference");
    block.title = toString(link || node);
    block.url = link?.url || "";
  }

  return block;
}

function normalizeBlockType(node) {
  if (node.type === "paragraph" && Array.isArray(node.children)) {
    const meaningfulChildren = node.children.filter((child) => child.type !== "text" || child.value.trim().length > 0);
    if (meaningfulChildren.length === 1 && ["image", "imageReference"].includes(meaningfulChildren[0].type)) {
      return "image";
    }
    if (meaningfulChildren.length === 1 && ["link", "linkReference"].includes(meaningfulChildren[0].type)) {
      return "link";
    }
  }

  switch (node.type) {
    case "blockquote":
      return "blockquote";
    case "code":
      return node.lang === "mermaid" ? "mermaid" : "code";
    case "definition":
      return "definition";
    case "footnoteDefinition":
      return "footnote";
    case "heading":
      return "heading";
    case "html":
      return "html";
    case "list":
      return "list";
    case "math":
      return "math";
    case "table":
      return "table";
    case "thematicBreak":
      return "thematicBreak";
    case "toml":
    case "yaml":
      return "frontmatter";
    default:
      return "paragraph";
  }
}
