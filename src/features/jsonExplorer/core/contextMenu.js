// 来源：main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0，WebApp/src/json/contextMenu.js。
// 除本来源说明外，保留原模块内容。

import {
  copyableNodeValue,
  formatJSONPath,
  formatJSONPointer,
} from "./document.js";

export const JSONContextMenuAction = Object.freeze({
  copyKey: "copyKey",
  copyValue: "copyValue",
  copyJSONPath: "copyJSONPath",
  copyJSONPointer: "copyJSONPointer",
  openInEditor: "openInEditor",
});

export function jsonContextMenuDescriptor(node, localization) {
  if (!node || !localization) {
    return null;
  }

  return {
    kind: "jsonPreview",
    nodeID: node.id,
    canCopyKey: node.key !== null,
    canCopyPointer: node.path.length > 0,
    labels: {
      copyKey: localization.copyKey,
      copyValue: localization.copyValue,
      copyJSONPath: localization.copyJSONPath,
      copyJSONPointer: localization.copyJSONPointer,
    },
  };
}

export function jsonContextMenuCopyText(action, node, document) {
  if (!node || !document) {
    return null;
  }

  switch (action) {
    case JSONContextMenuAction.copyKey:
      return node.key === null ? null : String(node.key);
    case JSONContextMenuAction.copyValue:
      return copyableNodeValue(node, document.format);
    case JSONContextMenuAction.copyJSONPath:
      return formatJSONPath(node.path);
    case JSONContextMenuAction.copyJSONPointer:
      return node.path.length === 0 ? null : formatJSONPointer(node.path);
    default:
      return null;
  }
}
