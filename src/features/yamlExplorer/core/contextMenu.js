// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/yaml/contextMenu.js。
// 仅调整共享JSON模块的导入路径，其余保留原内容。

import {
  copyableYAMLNodeValue,
  formatYAMLPath,
} from "./document.js";

export const YAMLContextMenuAction = Object.freeze({
  copyKey: "copyKey",
  copyValue: "copyValue",
  copyPath: "copyJSONPath",
  openInEditor: "openInEditor",
});

export function yamlContextMenuDescriptor(node, localization) {
  if (!node || !localization) {
    return null;
  }
  return {
    kind: "yamlPreview",
    nodeID: node.id,
    canCopyKey: node.key !== null,
    labels: {
      copyKey: localization.copyKey,
      copyValue: localization.copyValue,
      copyJSONPath: localization.copyJSONPath,
    },
  };
}

export function yamlContextMenuCopyText(action, node, document) {
  if (!node || !document) {
    return null;
  }
  switch (action) {
    case YAMLContextMenuAction.copyKey:
      return node.key === null ? null : String(node.key);
    case YAMLContextMenuAction.copyValue:
      return copyableYAMLNodeValue(node, document);
    case YAMLContextMenuAction.copyPath:
      return formatYAMLPath(node.path);
    default:
      return null;
  }
}
