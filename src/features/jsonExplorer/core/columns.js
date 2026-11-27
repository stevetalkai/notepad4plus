// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/columns.js。
// 除本来源说明外，保留原模块内容。

export function columnsForSelection(document, selectedId, viewRootId = null) {
  const documentRoot = document?.root;
  if (!documentRoot) {
    return [];
  }
  const viewRoot = document.nodesById.get(viewRootId) || documentRoot;
  if (viewRoot.children.length === 0) {
    return [{
      parent: viewRoot,
      nodes: [viewRoot],
      selectedId: viewRoot.id,
    }];
  }

  const requestedSelection = document.nodesById.get(selectedId) || viewRoot;
  const selected = nodeIsWithin(document, requestedSelection, viewRoot)
    ? requestedSelection
    : viewRoot;
  const lineage = nodeLineage(document, selected);
  const viewRootIndex = lineage.findIndex(node => node.id === viewRoot.id);
  const visibleLineage = lineage.slice(Math.max(0, viewRootIndex));
  const columns = [];

  for (let depth = 0; depth < visibleLineage.length; depth += 1) {
    const parent = visibleLineage[depth];
    if (parent.children.length === 0) {
      break;
    }
    columns.push({
      parent,
      nodes: parent.children,
      selectedId: visibleLineage[depth + 1]?.id || null,
    });
  }
  return columns;
}

/// 选中某个节点时该把哪个节点当作视图根。叶子节点自身没有子列，
/// 直接当视图根会让列浏览器塌成只剩一行，所以退回它的父节点。
export function viewRootForNode(document, nodeOrId) {
  const documentRoot = document?.root;
  if (!documentRoot) {
    return null;
  }
  const node = typeof nodeOrId === "string"
    ? document.nodesById.get(nodeOrId)
    : nodeOrId;
  if (!node) {
    return documentRoot;
  }
  if (node.children.length > 0) {
    return node;
  }
  return document.nodesById.get(node.parentId) || documentRoot;
}

export function moveColumnSelection(document, selectedId, direction, viewRootId = null) {
  const documentRoot = document?.root;
  if (!documentRoot) {
    return null;
  }
  const viewRoot = document.nodesById.get(viewRootId) || documentRoot;
  const requestedSelection = document.nodesById.get(selectedId) || viewRoot;
  const selected = nodeIsWithin(document, requestedSelection, viewRoot)
    ? requestedSelection
    : viewRoot;

  if (direction === "left") {
    if (selected.id === viewRoot.id) {
      return viewRoot;
    }
    return selected.parentId
      ? document.nodesById.get(selected.parentId) || viewRoot
      : viewRoot;
  }

  if (direction === "right") {
    return selected.children[0] || selected;
  }

  if (direction !== "up" && direction !== "down") {
    return selected;
  }

  if (selected.id === viewRoot.id || !selected.parentId) {
    return viewRoot.children[0] || viewRoot;
  }
  const parent = document.nodesById.get(selected.parentId);
  const siblings = parent?.children || [];
  const selectedIndex = siblings.findIndex(node => node.id === selected.id);
  if (selectedIndex < 0) {
    return selected;
  }
  const delta = direction === "up" ? -1 : 1;
  const targetIndex = Math.max(0, Math.min(siblings.length - 1, selectedIndex + delta));
  return siblings[targetIndex] || selected;
}

export function nodeLineage(document, node) {
  const lineage = [];
  let current = node;
  while (current) {
    lineage.unshift(current);
    current = current.parentId
      ? document.nodesById.get(current.parentId)
      : null;
  }
  return lineage;
}

export function nodeIsWithin(document, nodeOrId, ancestorOrId) {
  const node = typeof nodeOrId === "string"
    ? document?.nodesById.get(nodeOrId)
    : nodeOrId;
  const ancestor = typeof ancestorOrId === "string"
    ? document?.nodesById.get(ancestorOrId)
    : ancestorOrId;
  if (!node || !ancestor) {
    return false;
  }

  let current = node;
  while (current) {
    if (current.id === ancestor.id) {
      return true;
    }
    current = current.parentId
      ? document.nodesById.get(current.parentId)
      : null;
  }
  return false;
}
